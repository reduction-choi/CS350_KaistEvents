/**
 * Adapter that feeds database rows into the existing in-memory My Events service
 * (src/myEventsService.js, SRS 4.8) so that its tested tab/sort/position/snapshot logic is
 * reused unchanged. Only the current user's records (plus the waitlist rows needed for
 * position numbers) are loaded per request.
 */
import { db, transaction } from '../db/pool.js';
import { now } from '../lib/clock.js';
import { iso } from '../lib/time.js';
import { isId } from '../lib/validate.js';
import { notFound, conflict, forbidden } from '../lib/errors.js';
import {
  getHistoricalEnrollment, getMyEventDetail, listMyEvents,
} from '../myEventsService.js';
import { completedSnapshot, effectiveState, locationText } from './eventCommon.js';
import { canSelfCancel } from './enrollmentService.js';

function parseSnapshot(value) {
  if (!value) return null;
  return typeof value === 'string' ? JSON.parse(value) : value;
}

function toStoreEvent(row, at) {
  const state = effectiveState(row, at);
  return {
    id: row.id,
    organizationId: row.organization_id,
    title: row.title,
    startAt: iso(row.start_at),
    endAt: iso(row.end_at),
    location: locationText(row),
    state: state === 'DRAFT' ? 'PUBLISHED' : state,
    cancelledAt: iso(row.cancelled_at),
    cancellationReason: row.cancellation_reason,
    deletedAt: iso(row.deleted_at),
    completedSnapshot: parseSnapshot(row.completed_snapshot) ?? (state === 'COMPLETED' ? completedSnapshot(row) : null),
  };
}

async function buildStore({ enrollmentWhere, params, viewer, query = db, at = now() }) {
  const own = await query.q(`SELECT * FROM enrollments WHERE ${enrollmentWhere}`, params);
  const eventIds = [...new Set(own.map((e) => e.event_id))];
  const events = eventIds.length
    ? await query.q(
      `SELECT e.*, o.name AS organization_name FROM events e JOIN organizations o ON o.id = e.organization_id WHERE e.id IN (?)`,
      [eventIds],
    )
    : [];
  const waitlist = eventIds.length
    ? await query.q(
      `SELECT id, user_id, event_id, status, visibility, enqueued_at FROM enrollments
        WHERE event_id IN (?) AND status = 'WAITLISTED'`,
      [eventIds],
    )
    : [];
  const answers = own.length
    ? await query.q(
      `SELECT a.enrollment_id, a.value, q.label, q.position FROM enrollment_answers a
         JOIN registration_questions q ON q.id = a.question_id WHERE a.enrollment_id IN (?) ORDER BY q.position`,
      [own.map((e) => e.id)],
    )
    : [];
  const assignments = viewer
    ? await query.q(`SELECT user_id, organization_id, status FROM organizer_assignments WHERE user_id = ? AND status <> 'REVOKED'`, [viewer.id])
    : [];

  const toStoreEnrollment = (row, withAnswers) => ({
    id: row.id,
    userId: row.user_id,
    eventId: row.event_id,
    status: row.status,
    visibility: row.visibility ?? 'PRIVATE',
    enqueuedAt: iso(row.enqueued_at),
    registeredAt: iso(row.registered_at),
    promotedAt: iso(row.promoted_at),
    cancelledAt: iso(row.cancelled_at),
    answers: withAnswers
      ? answers.filter((a) => a.enrollment_id === row.id).map((a) => ({ question: a.label, answer: a.value }))
      : [],
  });

  const enrollments = own.map((row) => toStoreEnrollment(row, true));
  const ownIds = new Set(own.map((row) => row.id));
  for (const row of waitlist) if (!ownIds.has(row.id)) enrollments.push(toStoreEnrollment(row, false));

  return {
    at,
    rawEvents: new Map(events.map((e) => [e.id, e])),
    rawEnrollments: new Map(own.map((e) => [e.id, e])),
    store: {
      users: viewer ? [{ id: viewer.id, role: viewer.isAdmin ? 'ADMIN' : 'STUDENT', accountStatus: 'ACTIVE' }] : [],
      organizations: [...new Map(events.map((e) => [e.organization_id, { id: e.organization_id, name: e.organization_name }])).values()],
      organizerAssignments: assignments.map((a) => ({ userId: a.user_id, organizationId: a.organization_id, status: a.status })),
      events: events.map((e) => toStoreEvent(e, at)),
      enrollments,
    },
  };
}

/** Adds the event link and the cancel permission (SRS 3.1.4 "permitted actions"). */
function decorate(item, ctx) {
  if (!item) return item;
  const raw = ctx.rawEnrollments.get(item.enrollmentId);
  const event = raw && ctx.rawEvents.get(raw.event_id);
  if (!raw || !event) return item;
  const cancel = canSelfCancel(raw, event, ctx.at);
  return {
    ...item,
    eventId: event.deleted_at ? null : event.id,
    canCancel: cancel.allowed,
    cancelBlockedReason: cancel.reason,
  };
}

export async function listMyEventsFromDb(user, tab, page) {
  const ctx = await buildStore({ enrollmentWhere: 'user_id = ?', params: [user.id], viewer: user });
  const result = listMyEvents(ctx.store, user.id, tab, page, ctx.at);
  return { ...result, items: result.items.map((item) => decorate(item, ctx)) };
}

export async function getMyEventDetailFromDb(user, enrollmentId) {
  if (!isId(enrollmentId)) return null;
  const ctx = await buildStore({ enrollmentWhere: 'id = ? AND user_id = ?', params: [enrollmentId, user.id], viewer: user });
  return decorate(getMyEventDetail(ctx.store, user.id, enrollmentId, ctx.at), ctx);
}

/** Visibility change on an active, upcoming enrollment (REQ-SOC-12, REQ-HIST-08). */
export async function changeVisibilityInDb(user, enrollmentId, visibility) {
  if (!isId(enrollmentId)) throw notFound();
  if (visibility !== 'PRIVATE' && visibility !== 'PUBLIC') return { kind: 'invalid' };
  const notEditable = () => conflict('NOT_EDITABLE', 'This enrollment can no longer be changed.');

  return transaction(async (tx) => {
    // Account -> event -> enrollment follows the registration lock order.
    const account = await tx.one('SELECT status FROM users WHERE id = ? FOR UPDATE', [user.id]);
    if (!account || account.status !== 'ACTIVE') throw forbidden('Your account is not active.');
    const peek = await tx.one('SELECT event_id FROM enrollments WHERE id = ? AND user_id = ?', [enrollmentId, user.id]);
    if (!peek) throw notFound();
    const event = await tx.one('SELECT * FROM events WHERE id = ? FOR UPDATE', [peek.event_id]);
    const enrollment = await tx.one('SELECT * FROM enrollments WHERE id = ? AND user_id = ? FOR UPDATE', [enrollmentId, user.id]);
    if (!enrollment || !event) throw notFound();

    // Read the clock only after waiting for locks; never use a stale request timestamp.
    const at = now();
    if (event.deleted_at || !['PUBLISHED', 'REGISTRATION_CLOSED'].includes(effectiveState(event, at))
      || !['REGISTERED', 'WAITLISTED'].includes(enrollment.status)
      || !event.end_at || at >= new Date(event.end_at)) throw notEditable();

    const updated = await tx.q(
      `UPDATE enrollments SET visibility = ? WHERE id = ? AND user_id = ?
        AND status IN ('REGISTERED','WAITLISTED') RETURNING id`,
      [visibility, enrollmentId, user.id],
    );
    if (updated.affectedRows !== 1) throw notEditable();

    const ctx = await buildStore({ enrollmentWhere: 'id = ? AND user_id = ?', params: [enrollmentId, user.id], viewer: user, query: tx, at });
    const detail = getMyEventDetail(ctx.store, user.id, enrollmentId, at);
    if (!detail) throw notFound();
    return { kind: 'updated', detail: decorate(detail, ctx) };
  });
}

/** Cancelled / deleted event history access (REQ-HIST-06/07). */
export async function getHistoricalEnrollmentFromDb(user, enrollmentId) {
  if (!isId(enrollmentId)) return null;
  const ctx = await buildStore({ enrollmentWhere: 'id = ?', params: [enrollmentId], viewer: user });
  return getHistoricalEnrollment(ctx.store, { id: user.id, role: user.isAdmin ? 'ADMIN' : 'STUDENT', accountStatus: 'ACTIVE' }, enrollmentId, ctx.at);
}
