import { randomUUID } from 'node:crypto';
import { db, transaction } from '../db/pool.js';
import { now } from '../lib/clock.js';
import { iso } from '../lib/time.js';
import { FieldErrors, badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { isId, isString, len, optionalText, parsePage } from '../lib/validate.js';
import { inspectImage } from '../lib/images.js';
import { imageUrl } from './eventCommon.js';
import { myAssignments } from './organizationService.js';
import { nameError } from './authService.js';
import { audit } from './auditService.js';
import { enqueueEmail, suppressReminders } from './emailService.js';
import { promoteForRestoredUser, promoteWaitlist } from './enrollmentService.js';
import { verifyPassword } from '../lib/passwords.js';
import { formatKst } from '../lib/time.js';

/* ------------------------------------------------------------ me */

export async function getMe(userId) {
  const user = await db.one(
    `SELECT u.*, d.name AS department_name FROM users u LEFT JOIN organizations d ON d.id = u.department_id WHERE u.id = ?`,
    [userId],
  );
  if (!user) throw notFound();
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    bio: user.bio,
    pictureUrl: imageUrl(user.picture_image_id),
    pictureImageId: user.picture_image_id,
    department: user.department_id ? { id: user.department_id, name: user.department_name } : null,
    defaultVisibility: user.default_visibility,
    status: user.status,
    isAdmin: Boolean(user.is_admin),
    organizerAssignments: await myAssignments(user),
    createdAt: iso(user.created_at),
  };
}

/**
 * Profile edit (REQ-SOC-01). Email and roles are not editable here (REQ-AUTH-16).
 * Changing the default visibility never alters existing enrollments (REQ-SOC-12).
 */
export async function updateMe(user, body) {
  const errors = new FieldErrors();
  const sets = {};
  for (const forbiddenKey of ['email', 'isAdmin', 'status', 'organizerAssignments']) {
    if (body && forbiddenKey in body) errors.add(forbiddenKey, 'This field cannot be changed here.');
  }
  if (body && 'name' in body) {
    const error = nameError(body.name);
    if (error) errors.add('name', error);
    else sets.name = body.name.trim();
  }
  if (body && 'bio' in body) {
    const bio = optionalText(body.bio);
    if (bio === undefined || (bio && len(bio) > 500)) errors.add('bio', 'Bio may be at most 500 characters.');
    else sets.bio = bio;
  }
  if (body && 'departmentId' in body) {
    if (body.departmentId === null || body.departmentId === '') sets.department_id = null;
    else {
      const dept = isId(body.departmentId) && (await db.one('SELECT type, active FROM organizations WHERE id = ?', [body.departmentId]));
      if (!dept || dept.type !== 'DEPARTMENT' || !dept.active) errors.add('departmentId', 'Choose an active department.');
      else sets.department_id = body.departmentId;
    }
  }
  if (body && 'defaultVisibility' in body) {
    if (!['PRIVATE', 'PUBLIC'].includes(body.defaultVisibility)) errors.add('defaultVisibility', 'Choose Private or Public to friends.');
    else sets.default_visibility = body.defaultVisibility;
  }
  if (body && 'pictureImageId' in body) {
    if (body.pictureImageId === null) sets.picture_image_id = null;
    else {
      const image = isId(body.pictureImageId) && (await db.one('SELECT owner_id FROM images WHERE id = ?', [body.pictureImageId]));
      if (!image || image.owner_id !== user.id) errors.add('pictureImageId', 'Upload the picture again.');
      else sets.picture_image_id = body.pictureImageId;
    }
  }
  errors.throwIfAny();
  const columns = Object.keys(sets);
  if (columns.length) {
    await db.q(
      `UPDATE users SET ${columns.map((c) => `${c} = ?`).join(', ')}, updated_at = ? WHERE id = ?`,
      [...columns.map((c) => sets[c]), now(), user.id],
    );
  }
  return getMe(user.id);
}

/* ------------------------------------------------------------ images */

/** Stores a validated upload with an application-generated id (REQ-SEC-06/07). */
export async function storeImage(user, file) {
  if (!file) throw badRequest('Choose an image file.', { file: 'Choose a JPEG or PNG image.' });
  const info = inspectImage(file.buffer, file.mimetype);
  if (info.error) throw badRequest(info.error, { file: info.error });
  const id = randomUUID();
  await db.q(
    `INSERT INTO images (id, owner_id, mime_type, width, height, byte_size, data, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, user.id, info.type, info.width, info.height, file.buffer.length, file.buffer, now()],
  );
  return { id, url: imageUrl(id), width: info.width, height: info.height };
}

export async function loadImage(id) {
  if (!isId(id)) throw notFound();
  const image = await db.one('SELECT mime_type, data FROM images WHERE id = ?', [id]);
  if (!image) throw notFound();
  return image;
}

/* ------------------------------------------------------------ admin: accounts */

export async function searchAccounts(query) {
  const page = parsePage(query.page);
  const q = isString(query.q) ? query.q.trim().toLowerCase() : '';
  const where = q ? 'WHERE LOWER(u.name) LIKE ? OR u.email LIKE ?' : '';
  const params = q ? [`%${q}%`, `%${q}%`] : [];
  const total = Number((await db.one(`SELECT COUNT(*) AS n FROM users u ${where}`, params)).n);
  const rows = await db.q(`SELECT u.* FROM users u ${where} ORDER BY u.name, u.id LIMIT 50 OFFSET ?`, [...params, (page - 1) * 50]);
  const ids = rows.map((r) => r.id);
  const assignments = ids.length
    ? await db.q(
      `SELECT s.id, s.user_id, s.status, o.id AS organization_id, o.name FROM organizer_assignments s
         JOIN organizations o ON o.id = s.organization_id WHERE s.user_id IN (?) AND s.status <> 'REVOKED'`,
      [ids],
    )
    : [];
  return {
    items: rows.map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      status: u.status,
      isAdmin: Boolean(u.is_admin),
      suspendedReason: u.suspended_reason,
      createdAt: iso(u.created_at),
      assignments: assignments.filter((a) => a.user_id === u.id).map((a) => ({
        id: a.id, status: a.status, organization: { id: a.organization_id, name: a.name },
      })),
    })),
    page,
    pageSize: 50,
    total,
    totalPages: Math.ceil(total / 50),
  };
}

/**
 * Suspension revokes sessions and hides the account socially but keeps Registered seats,
 * friendships and history (REQ-ADMIN-03..05, REQ-ADMIN-17).
 */
export async function setAccountSuspended(admin, targetId, suspend, body) {
  if (!isId(targetId)) throw notFound();
  const reason = optionalText(body?.reason);
  if (!reason || len(reason) > 1000) throw badRequest('A reason is required.', { reason: 'Enter a reason of 1 to 1000 characters.' });
  if (body?.confirm !== true) throw badRequest('Confirm this action.', { confirm: 'Confirm this action.' });
  if (suspend && targetId === admin.id) throw forbidden('You cannot suspend your own account.');
  return transaction(async (tx) => {
    const target = await tx.one('SELECT * FROM users WHERE id = ? FOR UPDATE', [targetId]);
    if (!target) throw notFound();
    if (target.status === 'DELETED') throw conflict('ACCOUNT_DELETED', 'This account has been deleted.');
    if (suspend) {
      if (target.status === 'SUSPENDED') throw conflict('ALREADY_SUSPENDED', 'The account is already suspended.');
      if (target.is_admin) {
        const admins = Number((await tx.one(`SELECT COUNT(*) AS n FROM users WHERE is_admin = 1 AND status = 'ACTIVE'`)).n);
        if (admins <= 1) throw forbidden('The last active Admin account cannot be suspended.');
      }
      await tx.q(`UPDATE users SET status = 'SUSPENDED', suspended_reason = ?, updated_at = ? WHERE id = ?`, [reason, now(), targetId]);
      await tx.q('DELETE FROM sessions WHERE user_id = ?', [targetId]);
    } else {
      if (target.status !== 'SUSPENDED') throw conflict('NOT_SUSPENDED', 'The account is not suspended.');
      await tx.q(`UPDATE users SET status = 'ACTIVE', suspended_reason = NULL, updated_at = ? WHERE id = ?`, [now(), targetId]);
      // restored queue entries keep original order and may now be promoted (REQ-REG-15)
      await promoteForRestoredUser(tx, targetId);
    }
    const auditRow = randomUUID();
    await audit(tx, {
      actorId: admin.id, action: suspend ? 'ACCOUNT_SUSPEND' : 'ACCOUNT_RESTORE', targetType: 'ACCOUNT', targetId, reason,
    });
    await enqueueEmail(tx, {
      to: target.email,
      userId: target.id,
      triggerId: `account:${targetId}:${suspend ? 'suspend' : 'restore'}:${auditRow}`,
      kind: 'ACCOUNT_STATUS',
      subject: suspend ? 'Your KAIST Events account was suspended' : 'Your KAIST Events account was restored',
      text: suspend
        ? `An administrator suspended your account.\nReason: ${reason}\n\nYour existing registrations are kept, and you will still receive mandatory event change and cancellation emails.`
        : `An administrator restored your account. You can log in again.\nNote: ${reason}`,
    });
    return { status: suspend ? 'SUSPENDED' : 'ACTIVE' };
  });
}

/* ------------------------------------------------------------ announcements */

function validateAnnouncement(body) {
  const errors = new FieldErrors();
  const subject = isString(body?.subject) ? body.subject.trim() : '';
  const text = isString(body?.body) ? body.body.trim() : '';
  if (!subject || len(subject) > 160) errors.add('subject', 'Subject must be 1 to 160 characters.');
  if (!text || len(text) > 5000) errors.add('body', 'Body must be 1 to 5000 characters.');
  errors.throwIfAny();
  return { subject, text };
}

export async function previewAnnouncement(body) {
  const { subject, text } = validateAnnouncement(body);
  const count = Number((await db.one(`SELECT COUNT(*) AS n FROM users WHERE status = 'ACTIVE'`)).n);
  return { subject, body: text, recipientCount: count, recipients: 'All active verified accounts (each receives an individual email)' };
}

/**
 * Captures recipients at confirmation and queues individual emails (REQ-MAIL-15, REQ-ADMIN-14).
 * `requestKey` makes a retried send idempotent (AT-20).
 */
export async function sendAnnouncement(admin, body) {
  const { subject, text } = validateAnnouncement(body);
  if (body?.confirm !== true) throw badRequest('Confirm sending.', { confirm: 'Confirm this action.' });
  const requestKey = isString(body?.requestKey) && body.requestKey.length <= 100 && body.requestKey ? body.requestKey : null;
  if (!requestKey) throw badRequest('Missing request key.');
  return transaction(async (tx) => {
    const existing = await tx.one('SELECT * FROM announcements WHERE request_key = ?', [requestKey]);
    if (existing) return { id: existing.id, recipientCount: existing.recipient_count, duplicate: true };
    const recipients = await tx.q(`SELECT id, email FROM users WHERE status = 'ACTIVE'`);
    const id = randomUUID();
    await tx.q(
      `INSERT INTO announcements (id, request_key, subject, body, created_by, recipient_count, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [id, requestKey, subject, text, admin.id, recipients.length, now()],
    );
    for (const r of recipients) {
      await enqueueEmail(tx, { to: r.email, userId: r.id, triggerId: `announcement:${id}`, kind: 'ANNOUNCEMENT', subject, text });
    }
    await audit(tx, {
      actorId: admin.id, action: 'ANNOUNCEMENT_SEND', targetType: 'ANNOUNCEMENT', targetId: id,
      metadata: { subject, recipientCount: recipients.length },
    });
    return { id, recipientCount: recipients.length, duplicate: false };
  });
}

export async function listAnnouncements() {
  const rows = await db.q(
    `SELECT a.*, u.name AS admin_name FROM announcements a JOIN users u ON u.id = a.created_by ORDER BY a.created_at DESC LIMIT 100`,
  );
  return {
    items: rows.map((a) => ({
      id: a.id, subject: a.subject, body: a.body, recipientCount: a.recipient_count,
      createdBy: a.admin_name, createdAt: iso(a.created_at),
    })),
  };
}

/* ------------------------------------------------------------ account deletion */

/**
 * Self-service account deletion (anonymized soft delete).
 * Personal data (name, email, bio, picture, password, form answers) is removed, but the
 * enrollment rows stay as anonymous history so organizer counts and outcomes remain valid
 * (REQ-DATA-06/10). Active enrollments for events that have not ended are cancelled and
 * freed seats go to the waitlist. The email address becomes available for a new signup.
 */
export async function deleteOwnAccount(user, body) {
  const errors = new FieldErrors();
  if (!isString(body?.password) || !body.password) errors.add('password', 'Enter your password.');
  if (body?.confirm !== true) errors.add('confirm', 'Confirm that you want to delete your account.');
  errors.throwIfAny();
  const row = await db.one('SELECT password_hash FROM users WHERE id = ?', [user.id]);
  if (!row || !(await verifyPassword(body.password, row.password_hash))) {
    throw badRequest('The password is incorrect.', { password: 'The password is incorrect.' });
  }

  return transaction(async (tx) => {
    const at = now();
    const account = await tx.one('SELECT * FROM users WHERE id = ? FOR UPDATE', [user.id]);
    if (!account || account.status === 'DELETED') throw notFound();
    if (account.is_admin) {
      const admins = Number((await tx.one(`SELECT COUNT(*) AS n FROM users WHERE is_admin = 1 AND status = 'ACTIVE'`)).n);
      if (admins <= 1) throw forbidden('The last active Admin account cannot be deleted. Provision another Admin first.');
    }

    // 1) cancel active enrollments for events that have not ended; release seats (events locked in id order)
    const active = await tx.q(
      `SELECT en.id, en.status, en.event_id FROM enrollments en JOIN events e ON e.id = en.event_id
        WHERE en.user_id = ? AND en.status IN ('REGISTERED','WAITLISTED') AND e.end_at > ?
        ORDER BY en.event_id`,
      [user.id, at],
    );
    for (const enrollment of active) {
      const event = await tx.one(
        `SELECT e.*, o.name AS organization_name FROM events e JOIN organizations o ON o.id = e.organization_id
          WHERE e.id = ? FOR UPDATE OF e`,
        [enrollment.event_id],
      );
      await tx.q(`UPDATE enrollments SET status = 'STUDENT_CANCELLED', cancelled_at = ? WHERE id = ?`, [at, enrollment.id]);
      await suppressReminders(tx, { enrollmentId: enrollment.id });
      if (enrollment.status === 'REGISTERED') await promoteWaitlist(tx, event);
    }

    // 2) personal data: answers, social graph, pending mail, sessions, organizer access, applications
    await tx.q('DELETE FROM enrollment_answers WHERE enrollment_id IN (SELECT id FROM enrollments WHERE user_id = ?)', [user.id]);
    await tx.q('UPDATE enrollments SET visibility = ? WHERE user_id = ?', ['PRIVATE', user.id]);
    await tx.q('DELETE FROM friendships WHERE user_low = ? OR user_high = ?', [user.id, user.id]);
    await tx.q('DELETE FROM blocks WHERE blocker_id = ? OR blocked_id = ?', [user.id, user.id]);
    await tx.q(
      `UPDATE friend_requests SET status = 'CLEARED', decided_at = ? WHERE status = 'PENDING' AND (sender_id = ? OR recipient_id = ?)`,
      [at, user.id, user.id],
    );
    await tx.q(`UPDATE email_jobs SET status = 'SUPPRESSED', updated_at = ? WHERE recipient_user_id = ? AND status = 'PENDING'`, [at, user.id]);
    await tx.q('DELETE FROM sessions WHERE user_id = ?', [user.id]);
    await tx.q(
      `UPDATE organizer_applications SET status = 'WITHDRAWN', decided_at = ? WHERE applicant_id = ? AND status = 'PENDING'`,
      [at, user.id],
    );
    const assignments = await tx.q(`SELECT id, organization_id FROM organizer_assignments WHERE user_id = ? AND status <> 'REVOKED'`, [user.id]);
    for (const assignment of assignments) {
      await tx.q(
        `UPDATE organizer_assignments SET status = 'REVOKED', status_reason = 'Account deleted by its owner', updated_at = ? WHERE id = ?`,
        [at, assignment.id],
      );
    }

    // 3) confirmation email to the original address, then anonymize the account row
    await enqueueEmail(tx, {
      to: account.email,
      triggerId: `account:${account.id}:deleted`,
      kind: 'ACCOUNT_DELETED',
      subject: 'Your KAIST Events account was deleted',
      text: `Your KAIST Events account was deleted at ${formatKst(at)}.\n${active.length ? `${active.length} active registration(s) or waitlist entr(ies) were cancelled.\n` : ''}You can sign up again with this email at any time.\n\nIf you did not do this, contact the KAIST Events administrators.`,
    });
    const pictureId = account.picture_image_id;
    await tx.q(
      `UPDATE users SET status = 'DELETED', email = ?, name = 'Deleted user', bio = NULL, picture_image_id = NULL,
              department_id = NULL, password_hash = '!deleted', is_admin = 0, suspended_reason = NULL,
              deleted_at = ?, updated_at = ?
        WHERE id = ?`,
      [`deleted+${account.id}@deleted.invalid`, at, at, user.id],
    );
    if (pictureId) {
      const usedByEvent = await tx.one('SELECT 1 AS x FROM events WHERE image_id = ? LIMIT 1', [pictureId]);
      if (!usedByEvent) await tx.q('DELETE FROM images WHERE id = ?', [pictureId]);
    }
    await audit(tx, {
      actorId: user.id, action: 'ACCOUNT_DELETE', targetType: 'ACCOUNT', targetId: user.id,
      metadata: { cancelledEnrollments: active.length, revokedAssignments: assignments.length },
    });
    return { status: 'DELETED', cancelledEnrollments: active.length };
  });
}
