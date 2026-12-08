import { randomUUID } from 'node:crypto';
import { db, transaction, isDuplicate } from '../db/pool.js';
import { now } from '../lib/clock.js';
import { iso } from '../lib/time.js';
import { FieldErrors, badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { isEmail, isHttpsUrl, isId, isString, len, normalizeEmail, optionalText } from '../lib/validate.js';
import { audit } from './auditService.js';
import { enqueueEmail } from './emailService.js';
import { APP_BASE_URL } from '../config.js';

const serializeOrg = (o) => ({
  id: o.id,
  name: o.name,
  type: o.type,
  description: o.description,
  contactEmail: o.contact_email,
  affiliationId: o.affiliation_id,
  affiliationName: o.affiliation_name ?? null,
  active: Boolean(o.active),
  createdAt: iso(o.created_at),
  updatedAt: iso(o.updated_at),
});

const ORG_SELECT = `SELECT o.*, a.name AS affiliation_name FROM organizations o LEFT JOIN organizations a ON a.id = o.affiliation_id`;

/* ------------------------------------------------------------ public lists */

export async function listOrganizations({ includeInactive = false } = {}) {
  const rows = await db.q(`${ORG_SELECT} ${includeInactive ? '' : 'WHERE o.active = 1'} ORDER BY o.name`);
  return { items: rows.map(serializeOrg) };
}

export async function listDepartments() {
  const rows = await db.q(`${ORG_SELECT} WHERE o.active = 1 AND o.type = 'DEPARTMENT' ORDER BY o.name`);
  return { items: rows.map(serializeOrg) };
}

/* ------------------------------------------------------------ admin: organizations */

function validateOrg(body, errors, partial) {
  const out = {};
  if (!partial || body.name !== undefined) {
    const name = isString(body.name) ? body.name.trim() : '';
    if (!name || len(name) > 120) errors.add('name', 'Name must be 1 to 120 characters.');
    out.name = name;
  }
  if (!partial || body.type !== undefined) {
    if (!['DEPARTMENT', 'CLUB'].includes(body.type)) errors.add('type', 'Choose Department or Club.');
    out.type = body.type;
  }
  if (!partial || body.description !== undefined) {
    const description = optionalText(body.description);
    if (description === undefined || (description && len(description) > 1000)) {
      errors.add('description', 'Description may be at most 1000 characters.');
    }
    out.description = description ?? null;
  }
  if (!partial || body.contactEmail !== undefined) {
    if (!isEmail(body.contactEmail)) errors.add('contactEmail', 'Enter a valid contact email.');
    out.contactEmail = normalizeEmail(body.contactEmail);
  }
  if (!partial || body.affiliationId !== undefined) {
    out.affiliationId = body.affiliationId || null;
  }
  return out;
}

async function checkAffiliation(tx, type, affiliationId, selfId, errors) {
  if (!affiliationId) return;
  if (type !== 'CLUB') { errors.add('affiliationId', 'Only clubs can reference an affiliated department.'); return; }
  if (!isId(affiliationId) || affiliationId === selfId) { errors.add('affiliationId', 'Choose an active department.'); return; }
  const dept = await tx.one(`SELECT type, active FROM organizations WHERE id = ?`, [affiliationId]);
  if (!dept || dept.type !== 'DEPARTMENT' || !dept.active) errors.add('affiliationId', 'Choose an active department.');
}

export async function createOrganization(admin, body) {
  const errors = new FieldErrors();
  const data = validateOrg(body ?? {}, errors, false);
  await checkAffiliation(db, data.type, data.affiliationId, null, errors);
  errors.throwIfAny();
  const id = randomUUID();
  try {
    await transaction(async (tx) => {
      await tx.q(
        `INSERT INTO organizations (id, name, type, description, contact_email, affiliation_id, active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`,
        [id, data.name, data.type, data.description, data.contactEmail, data.type === 'CLUB' ? data.affiliationId : null, now(), now()],
      );
      await audit(tx, { actorId: admin.id, action: 'ORG_CREATE', targetType: 'ORGANIZATION', targetId: id, metadata: { name: data.name, type: data.type } });
    });
  } catch (error) {
    if (isDuplicate(error)) throw badRequest('Organization name already exists.', { name: 'An organization with this name already exists.' });
    throw error;
  }
  return serializeOrg(await db.one(`${ORG_SELECT} WHERE o.id = ?`, [id]));
}

export async function updateOrganization(admin, id, body) {
  if (!isId(id)) throw notFound();
  const existing = await db.one('SELECT * FROM organizations WHERE id = ?', [id]);
  if (!existing) throw notFound();
  const errors = new FieldErrors();
  const data = validateOrg(body ?? {}, errors, true);
  const type = data.type ?? existing.type;
  const affiliationId = data.affiliationId !== undefined ? data.affiliationId : existing.affiliation_id;
  if (type === 'DEPARTMENT' && existing.type === 'CLUB') { /* switching type clears affiliation */ }
  await checkAffiliation(db, type, type === 'CLUB' ? affiliationId : null, id, errors);
  errors.throwIfAny();
  const merged = {
    name: data.name ?? existing.name,
    type,
    description: data.description !== undefined ? data.description : existing.description,
    contactEmail: data.contactEmail ?? existing.contact_email,
    affiliationId: type === 'CLUB' ? affiliationId : null,
  };
  try {
    await transaction(async (tx) => {
      await tx.q(
        `UPDATE organizations SET name = ?, type = ?, description = ?, contact_email = ?, affiliation_id = ?, updated_at = ? WHERE id = ?`,
        [merged.name, merged.type, merged.description, merged.contactEmail, merged.affiliationId, now(), id],
      );
      await audit(tx, {
        actorId: admin.id, action: 'ORG_UPDATE', targetType: 'ORGANIZATION', targetId: id,
        metadata: { before: { name: existing.name, type: existing.type }, after: { name: merged.name, type: merged.type } },
      });
    });
  } catch (error) {
    if (isDuplicate(error)) throw badRequest('Organization name already exists.', { name: 'An organization with this name already exists.' });
    throw error;
  }
  return serializeOrg(await db.one(`${ORG_SELECT} WHERE o.id = ?`, [id]));
}

/** Deactivation blocks new applications and publication, preserving events (REQ-ORG-04). */
export async function setOrganizationActive(admin, id, active, reason) {
  if (!isId(id)) throw notFound();
  const text = optionalText(reason);
  if (text === undefined || (text && len(text) > 1000)) {
    throw badRequest('Reason too long.', { reason: 'Enter a reason of at most 1000 characters.' });
  }
  await transaction(async (tx) => {
    const result = await tx.q('UPDATE organizations SET active = ?, updated_at = ? WHERE id = ?', [active ? 1 : 0, now(), id]);
    if (result.affectedRows === 0) throw notFound();
    await audit(tx, {
      actorId: admin.id, action: active ? 'ORG_REACTIVATE' : 'ORG_DEACTIVATE', targetType: 'ORGANIZATION', targetId: id,
      reason: text ?? null,
    });
  });
  return serializeOrg(await db.one(`${ORG_SELECT} WHERE o.id = ?`, [id]));
}

/* ------------------------------------------------------------ applications */

const serializeApplication = (a) => ({
  id: a.id,
  organization: { id: a.organization_id, name: a.organization_name, type: a.organization_type },
  applicant: a.applicant_name ? { id: a.applicant_id, name: a.applicant_name, email: a.applicant_email, status: a.applicant_status } : undefined,
  justification: a.justification,
  evidenceUrl: a.evidence_url,
  status: a.status,
  decisionReason: a.decision_reason,
  decidedAt: iso(a.decided_at),
  createdAt: iso(a.created_at),
  organizationHasOrganizer: a.held === undefined ? undefined : Boolean(a.held),
});

const APP_SELECT = `
  SELECT a.*, o.name AS organization_name, o.type AS organization_type,
         u.name AS applicant_name, u.email AS applicant_email, u.status AS applicant_status,
         (SELECT COUNT(*) FROM organizer_assignments s WHERE s.organization_id = a.organization_id AND s.status <> 'REVOKED') AS held
    FROM organizer_applications a JOIN organizations o ON o.id = a.organization_id JOIN users u ON u.id = a.applicant_id`;

export async function applyForOrganizer(user, body) {
  const errors = new FieldErrors();
  const justification = isString(body?.justification) ? body.justification.trim() : '';
  if (!justification || len(justification) > 2000) errors.add('justification', 'Justification must be 1 to 2000 characters.');
  const evidence = optionalText(body?.evidenceUrl);
  if (evidence === undefined || (evidence && !isHttpsUrl(evidence))) errors.add('evidenceUrl', 'Evidence must be an HTTPS link.');
  if (!isId(body?.organizationId)) errors.add('organizationId', 'Choose an organization.');
  errors.throwIfAny();
  const org = await db.one('SELECT * FROM organizations WHERE id = ?', [body.organizationId]);
  if (!org || !org.active) throw badRequest('Choose an active organization.', { organizationId: 'Choose an active organization.' });
  const held = await db.one(
    `SELECT user_id FROM organizer_assignments WHERE organization_id = ? AND status <> 'REVOKED'`, [org.id],
  );
  if (held?.user_id === user.id) throw conflict('ALREADY_ASSIGNED', 'You already manage this organization.');
  const id = randomUUID();
  try {
    await db.q(
      `INSERT INTO organizer_applications (id, applicant_id, organization_id, justification, evidence_url, status, created_at)
       VALUES (?, ?, ?, ?, ?, 'PENDING', ?)`,
      [id, user.id, org.id, justification, evidence ?? null, now()],
    );
  } catch (error) {
    if (isDuplicate(error)) throw conflict('APPLICATION_PENDING', 'You already have a pending application for this organization.');
    throw error;
  }
  return serializeApplication(await db.one(`${APP_SELECT} WHERE a.id = ?`, [id]));
}

export async function myApplications(user) {
  const rows = await db.q(`${APP_SELECT} WHERE a.applicant_id = ? ORDER BY a.created_at DESC`, [user.id]);
  return { items: rows.map((r) => ({ ...serializeApplication(r), applicant: undefined, organizationHasOrganizer: undefined })) };
}

export async function withdrawApplication(user, id) {
  if (!isId(id)) throw notFound();
  const result = await db.q(
    `UPDATE organizer_applications SET status = 'WITHDRAWN', decided_at = ? WHERE id = ? AND applicant_id = ? AND status = 'PENDING'`,
    [now(), id, user.id],
  );
  if (result.affectedRows === 0) throw conflict('NOT_PENDING', 'Only pending applications can be withdrawn.');
  return { status: 'WITHDRAWN' };
}

export async function listApplications(query) {
  const status = ['PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN'].includes(query.status) ? query.status : null;
  const rows = await db.q(
    `${APP_SELECT} ${status ? 'WHERE a.status = ?' : ''} ORDER BY a.created_at DESC LIMIT 200`,
    status ? [status] : [],
  );
  return { items: rows.map(serializeApplication) };
}

/**
 * Atomic approval (REQ-ORG-07..09, Figure 12): the organization row is locked and vacancy and
 * applicant status are rechecked at commit; the unique index is a final guard.
 */
export async function decideApplication(admin, id, decision, body) {
  if (!isId(id)) throw notFound();
  const reason = optionalText(body?.reason);
  if (decision === 'reject' && !reason) throw badRequest('A reason is required.', { reason: 'Enter a reason for the applicant.' });
  if (reason && len(reason) > 1000) throw badRequest('Reason too long.', { reason: 'At most 1000 characters.' });
  try {
    return await transaction(async (tx) => {
      const app = await tx.one('SELECT * FROM organizer_applications WHERE id = ? FOR UPDATE', [id]);
      if (!app) throw notFound();
      if (app.status !== 'PENDING') throw conflict('NOT_PENDING', 'This application has already been decided.');
      const org = await tx.one('SELECT * FROM organizations WHERE id = ? FOR UPDATE', [app.organization_id]);
      const applicant = await tx.one('SELECT id, email, name, status FROM users WHERE id = ?', [app.applicant_id]);
      const at = now();
      if (decision === 'approve') {
        if (!applicant || applicant.status !== 'ACTIVE') throw conflict('APPLICANT_INACTIVE', 'The applicant account is not active.');
        if (!org.active) throw conflict('ORGANIZATION_INACTIVE', 'The organization is inactive.');
        const held = await tx.one(
          `SELECT id FROM organizer_assignments WHERE organization_id = ? AND status <> 'REVOKED' FOR UPDATE`, [org.id],
        );
        if (held) throw conflict('VACANCY_CONFLICT', 'This organization already has an assigned organizer.');
        await tx.q(
          `INSERT INTO organizer_assignments (id, user_id, organization_id, application_id, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'ACTIVE', ?, ?)`,
          [randomUUID(), applicant.id, org.id, app.id, at, at],
        );
      }
      const status = decision === 'approve' ? 'APPROVED' : 'REJECTED';
      await tx.q(
        `UPDATE organizer_applications SET status = ?, decided_by = ?, decided_at = ?, decision_reason = ? WHERE id = ?`,
        [status, admin.id, at, reason ?? null, app.id],
      );
      await audit(tx, {
        actorId: admin.id, action: decision === 'approve' ? 'APPLICATION_APPROVE' : 'APPLICATION_REJECT',
        targetType: 'APPLICATION', targetId: app.id, reason: reason ?? null,
        metadata: { organizationId: org.id, applicantId: app.applicant_id },
      });
      await enqueueEmail(tx, {
        to: applicant.email,
        userId: applicant.id,
        triggerId: `application:${app.id}:decision`,
        kind: 'ORGANIZER_DECISION',
        subject: `Organizer application ${status === 'APPROVED' ? 'approved' : 'rejected'}: ${org.name}`,
        text: `Your request to manage events for ${org.name} was ${status.toLowerCase()}.${reason ? `\nReason: ${reason}` : ''}\n\n${status === 'APPROVED' ? `Open the organizer dashboard: ${APP_BASE_URL}/organizer` : `See your applications: ${APP_BASE_URL}/profile`}`,
      });
      return { status };
    });
  } catch (error) {
    if (isDuplicate(error)) throw conflict('VACANCY_CONFLICT', 'This organization already has an assigned organizer.');
    throw error;
  }
}

/* ------------------------------------------------------------ assignments */

export async function listAssignments() {
  const rows = await db.q(
    `SELECT s.*, u.name AS user_name, u.email AS user_email, u.status AS user_status, o.name AS organization_name
       FROM organizer_assignments s JOIN users u ON u.id = s.user_id JOIN organizations o ON o.id = s.organization_id
      ORDER BY (s.status = 'REVOKED'), o.name`,
  );
  return {
    items: rows.map((s) => ({
      id: s.id,
      status: s.status,
      statusReason: s.status_reason,
      user: { id: s.user_id, name: s.user_name, email: s.user_email, status: s.user_status },
      organization: { id: s.organization_id, name: s.organization_name },
      createdAt: iso(s.created_at),
      updatedAt: iso(s.updated_at),
    })),
  };
}

/** Suspend / restore / revoke an assignment (REQ-ORG-12/14, REQ-MAIL-14). */
export async function changeAssignment(admin, id, action, body) {
  if (!isId(id)) throw notFound();
  const reason = optionalText(body?.reason);
  if (!reason || len(reason) > 1000) throw badRequest('A reason is required.', { reason: 'Enter a reason (1 to 1000 characters).' });
  const transitions = { suspend: ['ACTIVE', 'SUSPENDED'], restore: ['SUSPENDED', 'ACTIVE'], revoke: [null, 'REVOKED'] };
  const [from, to] = transitions[action];
  return transaction(async (tx) => {
    const assignment = await tx.one(
      `SELECT s.*, u.email, u.name, o.name AS organization_name FROM organizer_assignments s
         JOIN users u ON u.id = s.user_id JOIN organizations o ON o.id = s.organization_id WHERE s.id = ? FOR UPDATE`,
      [id],
    );
    if (!assignment) throw notFound();
    if (assignment.status === 'REVOKED' || (from && assignment.status !== from)) {
      throw conflict('INVALID_TRANSITION', `This assignment is ${assignment.status.toLowerCase()}.`);
    }
    await tx.q('UPDATE organizer_assignments SET status = ?, status_reason = ?, updated_at = ? WHERE id = ?', [to, reason, now(), id]);
    await audit(tx, {
      actorId: admin.id, action: `ASSIGNMENT_${action.toUpperCase()}`, targetType: 'ASSIGNMENT', targetId: id, reason,
      metadata: { userId: assignment.user_id, organizationId: assignment.organization_id },
    });
    const verb = { suspend: 'suspended', restore: 'restored', revoke: 'revoked' }[action];
    await enqueueEmail(tx, {
      to: assignment.email,
      userId: assignment.user_id,
      triggerId: `assignment:${id}:${action}:${randomUUID()}`,
      kind: 'ASSIGNMENT_CHANGE',
      subject: `Organizer access ${verb}: ${assignment.organization_name}`,
      text: `Your organizer access for ${assignment.organization_name} was ${verb} by an administrator.\nReason: ${reason}`,
    });
    return { status: to };
  });
}

/* ------------------------------------------------------------ authority */

/** Organizer authority check (REQ-ORG-15, REQ-EVENT-01). Returns the assignment row. */
export async function requireActiveAssignment(tx, user, organizationId) {
  if (!isId(organizationId)) throw notFound();
  const assignment = await tx.one(
    `SELECT s.*, o.active AS organization_active FROM organizer_assignments s JOIN organizations o ON o.id = s.organization_id
      WHERE s.user_id = ? AND s.organization_id = ? AND s.status <> 'REVOKED'`,
    [user.id, organizationId],
  );
  if (!assignment) throw notFound();
  if (assignment.status !== 'ACTIVE') throw forbidden('Your organizer access for this organization is suspended.', 'ASSIGNMENT_SUSPENDED');
  return assignment;
}

export async function myAssignments(user) {
  const rows = await db.q(
    `SELECT s.id, s.status, s.organization_id, o.name, o.type, o.active FROM organizer_assignments s
       JOIN organizations o ON o.id = s.organization_id
      WHERE s.user_id = ? AND s.status <> 'REVOKED' ORDER BY o.name`,
    [user.id],
  );
  return rows.map((r) => ({
    id: r.id, status: r.status,
    organization: { id: r.organization_id, name: r.name, type: r.type, active: Boolean(r.active) },
  }));
}
