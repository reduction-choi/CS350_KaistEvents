import { randomUUID } from 'node:crypto';
import { db, transaction, isDuplicate } from '../db/pool.js';
import { now } from '../lib/clock.js';
import { cancellationCutoff, formatKst, iso } from '../lib/time.js';
import { FieldErrors, conflict, forbidden, notFound } from '../lib/errors.js';
import { isId, isString, len } from '../lib/validate.js';
import { acceptsRegistration, effectiveState, loadQuestions } from './eventCommon.js';
import { enqueueEmail, eventHeader, eventLink, meetingLinkLine, queueReminders, suppressReminders } from './emailService.js';

const ACTIVE = ['REGISTERED', 'WAITLISTED'];

/* ------------------------------------------------------------ helpers */

/**
 * Other Registered or Waitlisted, noncancelled events overlapping [start, end) (REQ-REG-07,
 * extended by client decision #6: waitlist entries are compared too).
 */
export async function findConflicts(tx, userId, event) {
  const rows = await tx.q(
    `SELECT e.id, e.title, e.start_at, e.end_at, en.status FROM enrollments en JOIN events e ON e.id = en.event_id
      WHERE en.user_id = ? AND en.status IN ('REGISTERED','WAITLISTED') AND e.id <> ?
        AND e.state <> 'CANCELLED' AND e.deleted_at IS NULL
        AND e.start_at < ? AND ? < e.end_at
      ORDER BY e.start_at`,
    [userId, event.id, event.end_at, event.start_at],
  );
  return rows.map((r) => ({ eventId: r.id, title: r.title, startAt: iso(r.start_at), endAt: iso(r.end_at), status: r.status }));
}

export async function waitlistPosition(tx, enrollment) {
  if (enrollment.status !== 'WAITLISTED') return null;
  const row = await tx.one(
    `SELECT COUNT(*) AS n FROM enrollments
      WHERE event_id = ? AND status = 'WAITLISTED'
        AND (enqueued_at < ? OR (enqueued_at = ? AND id <= ?))`,
    [enrollment.event_id, enrollment.enqueued_at, enrollment.enqueued_at, enrollment.id],
  );
  return Number(row.n);
}

export async function loadAnswers(tx, enrollmentId) {
  return tx.q(
    `SELECT a.question_id, a.value, q.label, q.position FROM enrollment_answers a
       JOIN registration_questions q ON q.id = a.question_id WHERE a.enrollment_id = ? ORDER BY q.position`,
    [enrollmentId],
  );
}

/** Student self-cancellation is allowed strictly before 00:00 KST on the event date (BR-08). */
export function canSelfCancel(enrollment, event, at) {
  if (!ACTIVE.includes(enrollment.status)) return { allowed: false, reason: 'NOT_ACTIVE' };
  if (event.deleted_at || ['CANCELLED', 'COMPLETED'].includes(effectiveState(event, at))) {
    return { allowed: false, reason: 'EVENT_CLOSED' };
  }
  if (at >= cancellationCutoff(event.start_at)) return { allowed: false, reason: 'CUTOFF_PASSED' };
  return { allowed: true, reason: null };
}

export async function serializeOwnEnrollment(tx, enrollment, event, at) {
  const cancel = canSelfCancel(enrollment, event, at);
  return {
    id: enrollment.id,
    eventId: enrollment.event_id,
    status: enrollment.status,
    visibility: enrollment.visibility,
    enqueuedAt: iso(enrollment.enqueued_at),
    registeredAt: iso(enrollment.registered_at),
    promotedAt: iso(enrollment.promoted_at),
    cancelledAt: iso(enrollment.cancelled_at),
    waitlistPosition: await waitlistPosition(tx, enrollment),
    canCancel: cancel.allowed,
    cancelBlockedReason: cancel.reason,
    cancellationCutoff: cancellationCutoff(event.start_at).toISOString(),
    answers: (await loadAnswers(tx, enrollment.id)).map((a) => ({ questionId: a.question_id, label: a.label, value: a.value })),
  };
}

/** Validates answers against the event schema (REQ-FORM-05/06). Returns rows to insert. */
function validateAnswers(questions, rawAnswers, errors) {
  const answers = rawAnswers && typeof rawAnswers === 'object' && !Array.isArray(rawAnswers) ? rawAnswers : {};
  const byId = new Map(questions.map((q) => [q.id, q]));
  for (const key of Object.keys(answers)) {
    if (!byId.has(key)) errors.add(`answers.${key}`, 'Unknown question.');
  }
  const rows = [];
  for (const q of questions) {
    const raw = answers[q.id];
    const value = isString(raw) ? raw.trim() : raw == null ? '' : null;
    if (value === null) { errors.add(`answers.${q.id}`, 'Invalid answer.'); continue; }
    if (value === '') {
      if (q.required) errors.add(`answers.${q.id}`, 'This question is required.');
      continue;
    }
    if (q.type === 'SHORT_TEXT' && len(value) > 500) {
      errors.add(`answers.${q.id}`, 'Answers may be at most 500 characters.');
      continue;
    }
    if (q.type === 'SINGLE_CHOICE') {
      const options = typeof q.options === 'string' ? JSON.parse(q.options) : q.options ?? [];
      if (!options.includes(value)) { errors.add(`answers.${q.id}`, 'Choose one of the listed options.'); continue; }
    }
    rows.push({ questionId: q.id, value });
  }
  return rows;
}

async function lockEvent(tx, eventId) {
  if (!isId(eventId)) throw notFound();
  const event = await tx.one(
    `SELECT e.*, o.name AS organization_name FROM events e JOIN organizations o ON o.id = e.organization_id
      WHERE e.id = ? FOR UPDATE OF e`,
    [eventId],
  );
  if (!event || event.state === 'DRAFT' || event.deleted_at) throw notFound();
  return event;
}

/* ------------------------------------------------------------ promotion */

/**
 * Allocates free finite seats (or all seats for Unlimited) to the earliest eligible waitlist
 * entries, ordered by enqueue time then id (REQ-REG-13..18). Must run inside the caller's
 * transaction with the event row locked. Promotion stops at event start (BR-07).
 */
export async function promoteWaitlist(tx, event) {
  const at = now();
  if (event.deleted_at || !['PUBLISHED', 'REGISTRATION_CLOSED'].includes(event.state)) return [];
  if (at >= new Date(event.start_at)) return [];
  const registered = Number((await tx.one(
    `SELECT COUNT(*) AS n FROM enrollments WHERE event_id = ? AND status = 'REGISTERED'`, [event.id],
  )).n);
  const unlimited = Boolean(event.unlimited);
  const free = unlimited ? Infinity : Math.max(0, Number(event.capacity) - registered);
  if (free <= 0) return [];
  const candidates = await tx.q(
    `SELECT en.*, u.email, u.name FROM enrollments en JOIN users u ON u.id = en.user_id
      WHERE en.event_id = ? AND en.status = 'WAITLISTED' AND u.status = 'ACTIVE'
      ORDER BY en.enqueued_at, en.id ${unlimited ? '' : 'LIMIT ?'} FOR UPDATE OF en`,
    unlimited ? [event.id] : [event.id, free],
  );
  for (const candidate of candidates) {
    await tx.q(
      `UPDATE enrollments SET status = 'REGISTERED', registered_at = ?, promoted_at = ? WHERE id = ?`,
      [at, at, candidate.id],
    );
    const conflicts = await findConflicts(tx, candidate.user_id, event);
    const advisory = conflicts.length
      ? `\n\nNote: this event overlaps with your other registrations or waitlist entries:\n${conflicts.map((c) => `- ${c.title} (${formatKst(c.startAt)} – ${formatKst(c.endAt)})${c.status === 'WAITLISTED' ? ' [waitlisted]' : ''}`).join('\n')}\nYou remain registered; cancel one of them if needed before the cutoff.`
      : '';
    await enqueueEmail(tx, {
      to: candidate.email,
      userId: candidate.user_id,
      triggerId: `enrollment:${candidate.id}:promoted`,
      kind: 'PROMOTION',
      eventId: event.id,
      enrollmentId: candidate.id,
      subject: `You got a seat: ${event.title}`,
      text: `A seat became available and you have been moved from the waitlist to Registered.\n\n${eventHeader(event)}${meetingLinkLine(event)}\nCancellation is allowed until ${formatKst(cancellationCutoff(event.start_at))}.${advisory}\n\nDetails: ${eventLink(event.id)}`,
    });
    await queueReminders(tx, { enrollmentId: candidate.id, user: { id: candidate.user_id, email: candidate.email }, event });
  }
  return candidates.map((c) => c.id);
}

/* ------------------------------------------------------------ register */

/**
 * Native registration (REQ-REG-01..09). Within one transaction: lock the event, return any
 * existing active enrollment (idempotent), recheck eligibility, validate answers, require
 * conflict / late-cutoff acknowledgement, then commit Registered or Waitlisted with its email.
 */
export async function register(user, eventId, body) {
  try {
    return await transaction(async (tx) => {
      const at = now();
      const account = await tx.one('SELECT id, email, name, status, default_visibility FROM users WHERE id = ?', [user.id]);
      if (!account || account.status !== 'ACTIVE') throw forbidden('This account is suspended.', 'ACCOUNT_SUSPENDED');
      const event = await lockEvent(tx, eventId);

      const existing = await tx.one(
        `SELECT * FROM enrollments WHERE user_id = ? AND event_id = ? AND status IN ('REGISTERED','WAITLISTED')`,
        [user.id, event.id],
      );
      if (existing) {
        return { created: false, enrollment: await serializeOwnEnrollment(tx, existing, event, at) };
      }
      if (!acceptsRegistration(event, at)) {
        throw conflict('REGISTRATION_CLOSED', 'Registration for this event is closed.');
      }

      const errors = new FieldErrors();
      const visibility = body?.visibility ?? account.default_visibility;
      if (!['PRIVATE', 'PUBLIC'].includes(visibility)) errors.add('visibility', 'Choose Private or Public to friends.');
      const questions = await loadQuestions(tx, event.id);
      const answerRows = validateAnswers(questions, body?.answers, errors);
      errors.throwIfAny('Please complete the registration form.');

      const conflicts = await findConflicts(tx, user.id, event);
      if (conflicts.length && body?.acknowledgeConflicts !== true) {
        throw conflict('CONFLICT_ACK_REQUIRED', 'This event overlaps with events you are registered or waitlisted for.', { conflicts });
      }
      const cutoff = cancellationCutoff(event.start_at);
      if (at >= cutoff && body?.acknowledgeCutoff !== true) {
        throw conflict(
          'CUTOFF_ACK_REQUIRED',
          `Self-cancellation closed at ${formatKst(cutoff)}. If you enroll now you will not be able to cancel.`,
          { cancellationCutoff: cutoff.toISOString() },
        );
      }

      // seats released earlier must go to the waitlist before newcomers (BR-06)
      await promoteWaitlist(tx, event);
      const registered = Number((await tx.one(
        `SELECT COUNT(*) AS n FROM enrollments WHERE event_id = ? AND status = 'REGISTERED'`, [event.id],
      )).n);
      const status = event.unlimited || registered < Number(event.capacity) ? 'REGISTERED' : 'WAITLISTED';

      const id = randomUUID();
      await tx.q(
        `INSERT INTO enrollments (id, user_id, event_id, status, visibility, enqueued_at, registered_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, user.id, event.id, status, visibility, at, status === 'REGISTERED' ? at : null, at],
      );
      for (const row of answerRows) {
        await tx.q('INSERT INTO enrollment_answers (enrollment_id, question_id, value) VALUES (?, ?, ?)', [id, row.questionId, row.value]);
      }
      // question schema locks after the first successful enrollment (REQ-FORM-04)
      if (!event.form_locked) await tx.q('UPDATE events SET form_locked = 1 WHERE id = ?', [event.id]);

      const enrollment = await tx.one('SELECT * FROM enrollments WHERE id = ?', [id]);
      const position = await waitlistPosition(tx, enrollment);
      await enqueueEmail(tx, {
        to: account.email,
        userId: account.id,
        triggerId: `enrollment:${id}:created`,
        kind: status === 'REGISTERED' ? 'REGISTRATION' : 'WAITLIST',
        eventId: event.id,
        enrollmentId: id,
        subject: status === 'REGISTERED' ? `Registered: ${event.title}` : `Waitlisted: ${event.title}`,
        text: status === 'REGISTERED'
          ? `You are registered for this event.\n\n${eventHeader(event)}${meetingLinkLine(event)}\nCancellation is allowed until ${formatKst(cutoff)}.\n\nDetails: ${eventLink(event.id)}`
          : `The event is full, so you joined the waitlist at position ${position}.\nA waitlist position does not guarantee a seat. You will be emailed if you are promoted.\n\n${eventHeader(event)}\n\nDetails: ${eventLink(event.id)}`,
      });
      if (status === 'REGISTERED') {
        await queueReminders(tx, { enrollmentId: id, user: account, event });
      }
      return { created: true, enrollment: await serializeOwnEnrollment(tx, enrollment, event, at) };
    });
  } catch (error) {
    // concurrent duplicate submission: return the committed state (REQ-REG-02)
    if (isDuplicate(error)) {
      const existing = await db.one(
        `SELECT * FROM enrollments WHERE user_id = ? AND event_id = ? AND status IN ('REGISTERED','WAITLISTED')`,
        [user.id, eventId],
      );
      const event = existing && (await db.one('SELECT * FROM events WHERE id = ?', [eventId]));
      if (existing && event) return { created: false, enrollment: await serializeOwnEnrollment(db, existing, event, now()) };
    }
    throw error;
  }
}

/* ------------------------------------------------------------ cancel */

/** Self-cancellation with atomic FIFO promotion (REQ-REG-10..21, Figure 14). */
export async function cancelOwnEnrollment(user, enrollmentId) {
  if (!isId(enrollmentId)) throw notFound();
  return transaction(async (tx) => {
    const at = now();
    const peek = await tx.one('SELECT event_id FROM enrollments WHERE id = ? AND user_id = ?', [enrollmentId, user.id]);
    if (!peek) throw notFound();
    const event = await tx.one(
      `SELECT e.*, o.name AS organization_name FROM events e JOIN organizations o ON o.id = e.organization_id WHERE e.id = ? FOR UPDATE OF e`,
      [peek.event_id],
    );
    const enrollment = await tx.one('SELECT * FROM enrollments WHERE id = ? FOR UPDATE', [enrollmentId]);
    if (enrollment.status === 'STUDENT_CANCELLED') {
      return { enrollment: await serializeOwnEnrollment(tx, enrollment, event, at), promoted: 0 };
    }
    const check = canSelfCancel(enrollment, event, at);
    if (!check.allowed) {
      const cutoff = cancellationCutoff(event.start_at);
      if (check.reason === 'CUTOFF_PASSED') {
        throw conflict('CUTOFF_PASSED', `Cancellation closed at ${formatKst(cutoff)} (00:00 KST on the event date).`, {
          cancellationCutoff: cutoff.toISOString(),
        });
      }
      throw conflict(check.reason, 'This enrollment can no longer be cancelled.');
    }
    await tx.q(`UPDATE enrollments SET status = 'STUDENT_CANCELLED', cancelled_at = ? WHERE id = ?`, [at, enrollment.id]);
    await suppressReminders(tx, { enrollmentId: enrollment.id });
    await enqueueEmail(tx, {
      to: user.email,
      userId: user.id,
      triggerId: `enrollment:${enrollment.id}:cancelled`,
      kind: 'SELF_CANCELLATION',
      eventId: event.id,
      enrollmentId: enrollment.id,
      subject: `Cancelled: ${event.title}`,
      text: `Your ${enrollment.status === 'REGISTERED' ? 'registration' : 'waitlist entry'} was cancelled.\n\n${eventHeader(event)}\n\nDetails: ${eventLink(event.id)}`,
    });
    const promoted = enrollment.status === 'REGISTERED' ? await promoteWaitlist(tx, event) : [];
    const updated = await tx.one('SELECT * FROM enrollments WHERE id = ?', [enrollment.id]);
    return { enrollment: await serializeOwnEnrollment(tx, updated, event, at), promoted: promoted.length };
  });
}

/** Event-wide cancellation of active enrollments (used by event cancel and admin delete). */
export async function cancelAllForEvent(tx, event, { subject, text, triggerSuffix }) {
  const at = now();
  const active = await tx.q(
    `SELECT en.id, en.user_id, u.email FROM enrollments en JOIN users u ON u.id = en.user_id
      WHERE en.event_id = ? AND en.status IN ('REGISTERED','WAITLISTED') FOR UPDATE OF en`,
    [event.id],
  );
  await tx.q(
    `UPDATE enrollments SET status = 'EVENT_CANCELLED', cancelled_at = ? WHERE event_id = ? AND status IN ('REGISTERED','WAITLISTED')`,
    [at, event.id],
  );
  await suppressReminders(tx, { eventId: event.id });
  // suspended users still receive mandatory cancellation emails (REQ-MAIL-14)
  for (const row of active) {
    await enqueueEmail(tx, {
      to: row.email,
      userId: row.user_id,
      triggerId: `event:${event.id}:${triggerSuffix}`,
      kind: 'EVENT_CANCELLATION',
      eventId: event.id,
      enrollmentId: row.id,
      subject,
      text,
    });
  }
  return active.length;
}

/** Called when a suspended account is restored: it may now be first in a queue with free seats. */
export async function promoteForRestoredUser(tx, userId) {
  const events = await tx.q(
    `SELECT DISTINCT event_id FROM enrollments WHERE user_id = ? AND status = 'WAITLISTED'`, [userId],
  );
  for (const { event_id: eventId } of events) {
    const event = await tx.one(
      `SELECT e.*, o.name AS organization_name FROM events e JOIN organizations o ON o.id = e.organization_id WHERE e.id = ? FOR UPDATE OF e`,
      [eventId],
    );
    if (event) await promoteWaitlist(tx, event);
  }
}
