import { db } from '../db/pool.js';
import { now } from '../lib/clock.js';
import { cancellationCutoff, isCalendarDate, iso, kstMidnight } from '../lib/time.js';
import { FieldErrors, notFound } from '../lib/errors.js';
import { isId, isString, listParam, parsePage } from '../lib/validate.js';
import {
  CATEGORIES, EVENT_SELECT, LANGUAGES, acceptsRegistration, availability, capacityInfo, effectiveState,
  contactEmailFor, imageAltText, imageUrl, loadQuestions, locationText, serializeEventCard, serializeQuestion,
} from './eventCommon.js';
import { friendsAttending } from './socialService.js';
import { serializeOwnEnrollment } from './enrollmentService.js';
import { listEventAttachments } from './eventAttachmentService.js';

const PAGE_SIZE = 20;
const escapeLike = (value) => value.replace(/[\\%_]/g, (c) => `\\${c}`);

/**
 * Main discovery feed (REQ-DISC-02..13). Distinct filters are ANDed, multiple values in one
 * categorical filter are ORed.
 */
export async function discover(query) {
  const at = now();
  const errors = new FieldErrors();
  const where = [
    'e.deleted_at IS NULL',
    "e.state IN ('PUBLISHED','REGISTRATION_CLOSED')",
    'e.end_at > ?',
  ];
  const params = [at];

  const keyword = isString(query.q) ? query.q.trim() : '';
  if (keyword) {
    const like = `%${escapeLike(keyword.toLowerCase())}%`;
    where.push('(LOWER(e.title) LIKE ? OR LOWER(e.description) LIKE ? OR LOWER(o.name) LIKE ? OR LOWER(e.tags) LIKE ?)');
    params.push(like, like, like, like);
  }

  // KST calendar date range overlapping the event interval (REQ-DISC-07)
  const from = isString(query.from) && query.from ? query.from : null;
  const to = isString(query.to) && query.to ? query.to : null;
  if (from && !isCalendarDate(from)) errors.add('from', 'Use a valid date in the YYYY-MM-DD format.');
  if (to && !isCalendarDate(to)) errors.add('to', 'Use a valid date in the YYYY-MM-DD format.');
  if (from && to && isCalendarDate(from) && isCalendarDate(to) && from > to) {
    errors.add('to', 'The end date must be on or after the start date.');
  }
  errors.throwIfAny('Please correct the filters.');
  if (from) { where.push('e.end_at > ?'); params.push(kstMidnight(from)); }
  if (to) { where.push('e.start_at < ?'); params.push(new Date(kstMidnight(to).getTime() + 86_400_000)); }

  const categories = listParam(query.category).filter((c) => CATEGORIES.includes(c));
  if (categories.length) { where.push('e.category IN (?)'); params.push(categories); }

  // bilingual events match both English and Korean (REQ-DISC-08)
  const languages = listParam(query.language).filter((l) => LANGUAGES.includes(l));
  if (languages.length) {
    const expanded = new Set(languages);
    if (languages.includes('ENGLISH') || languages.includes('KOREAN')) expanded.add('ENGLISH_KOREAN');
    where.push('e.language IN (?)');
    params.push([...expanded]);
  }

  const organizations = listParam(query.organizationId).filter(isId);
  if (organizations.length) { where.push('e.organization_id IN (?)'); params.push(organizations); }

  const departments = listParam(query.departmentId).filter(isId);
  if (departments.length) {
    where.push("((o.type = 'DEPARTMENT' AND o.id IN (?)) OR (o.type = 'CLUB' AND o.affiliation_id IN (?)))");
    params.push(departments, departments);
  }

  const location = isString(query.location) ? query.location.trim() : '';
  if (location) { where.push('LOWER(e.venue) LIKE ?'); params.push(`%${escapeLike(location.toLowerCase())}%`); }

  // free spots: currently accepting registration with seats left or unlimited (REQ-DISC-10)
  if (query.freeOnly === 'true' || query.freeOnly === '1') {
    where.push(`e.state = 'PUBLISHED' AND e.registration_deadline > ? AND e.start_at > ?
      AND (e.unlimited = 1 OR e.capacity > (SELECT COUNT(*) FROM enrollments x WHERE x.event_id = e.id AND x.status = 'REGISTERED'))`);
    params.push(at, at);
  }

  const page = parsePage(query.page);
  const clause = where.join(' AND ');
  const total = Number((await db.one(
    `SELECT COUNT(*) AS n FROM events e JOIN organizations o ON o.id = e.organization_id WHERE ${clause}`, params,
  )).n);
  const rows = await db.q(
    `${EVENT_SELECT} WHERE ${clause} ORDER BY e.start_at, e.id LIMIT ? OFFSET ?`,
    [...params, PAGE_SIZE, (page - 1) * PAGE_SIZE],
  );
  return {
    items: rows.map((row) => serializeEventCard(row, at)),
    page,
    pageSize: PAGE_SIZE,
    total,
    totalPages: Math.ceil(total / PAGE_SIZE),
  };
}

async function viewerCanManage(viewer, event) {
  if (viewer.isAdmin) return true;
  const row = await db.one(
    `SELECT 1 AS x FROM organizer_assignments WHERE user_id = ? AND organization_id = ? AND status = 'ACTIVE'`,
    [viewer.id, event.organization_id],
  );
  return Boolean(row);
}

/**
 * Event detail for students (REQ-DISC-14..16). Cancelled or deleted events are visible only
 * to users with a related enrollment, Admins and the authorized organizer (REQ-HIST-06/07).
 */
export async function eventDetail(viewer, eventId) {
  if (!isId(eventId)) throw notFound();
  const at = now();
  const event = await db.one(`${EVENT_SELECT} WHERE e.id = ?`, [eventId]);
  if (!event) throw notFound();
  const manager = await viewerCanManage(viewer, event);
  if (event.state === 'DRAFT' && !manager) throw notFound();

  const ownLatest = await db.one(
    `SELECT * FROM enrollments WHERE user_id = ? AND event_id = ?
      ORDER BY (status IN ('REGISTERED','WAITLISTED')) DESC, created_at DESC LIMIT 1`,
    [viewer.id, event.id],
  );

  if (event.deleted_at) {
    if (!ownLatest && !manager) throw notFound();
    // minimal tombstone, no stale register action (REQ-HIST-07)
    const snapshot = typeof event.completed_snapshot === 'string' ? JSON.parse(event.completed_snapshot) : event.completed_snapshot;
    return {
      id: event.id,
      deleted: true,
      title: snapshot?.title ?? event.title,
      organization: { id: event.organization_id, name: snapshot?.organizationName ?? event.organization_name },
      startAt: snapshot?.startAt ?? iso(event.start_at),
      endAt: snapshot?.endAt ?? iso(event.end_at),
      deletedAt: iso(event.deleted_at),
    };
  }
  if (event.state === 'CANCELLED' && !ownLatest && !manager) throw notFound();

  const questions = await loadQuestions(db, event.id);
  const state = effectiveState(event, at);
  const cutoff = event.start_at ? cancellationCutoff(event.start_at) : null;
  const friends = state === 'COMPLETED' || state === 'CANCELLED' ? [] : await friendsAttending(db, viewer.id, event.id);
  const myEnrollment = ownLatest ? await serializeOwnEnrollment(db, ownLatest, event, at) : null;
  const canRegister = acceptsRegistration(event, at) && !(myEnrollment && ['REGISTERED', 'WAITLISTED'].includes(myEnrollment.status));
  // the meeting URL is for Registered students and the event's managers only (client decision #2)
  const online = event.mode === 'ONLINE' || event.mode === 'HYBRID';
  const showMeetingUrl = manager || myEnrollment?.status === 'REGISTERED';
  let meetingUrlStatus = null;
  if (online) meetingUrlStatus = !event.meeting_url ? 'NOT_SET' : showMeetingUrl ? 'AVAILABLE' : 'REGISTERED_ONLY';

  return {
    id: event.id,
    deleted: false,
    title: event.title,
    description: event.description,
    organization: { id: event.organization_id, name: event.organization_name },
    category: event.category,
    tags: event.tags,
    language: event.language,
    languageLabel: event.language_label,
    mode: event.mode,
    venue: event.venue,
    meetingUrl: meetingUrlStatus === 'AVAILABLE' ? event.meeting_url : null,
    meetingUrlStatus,
    location: locationText(event),
    startAt: iso(event.start_at),
    endAt: iso(event.end_at),
    registrationDeadline: iso(event.registration_deadline),
    contactEmail: contactEmailFor(event),
    contactText: event.contact_text,
    imageUrl: imageUrl(event.image_id),
    imageAlt: imageAltText(event),
    state,
    availability: availability(event, at),
    cancelledAt: iso(event.cancelled_at),
    cancellationReason: event.cancellation_reason,
    ...capacityInfo(event),
    cancellationCutoff: cutoff?.toISOString() ?? null,
    registrationAfterCutoff: cutoff ? at >= cutoff : false,
    canRegister,
    registerAction: canRegister ? (availability(event, at) === 'FULL' ? 'JOIN_WAITLIST' : 'REGISTER') : null,
    questions: questions.map(serializeQuestion),
    myEnrollment,
    friendsAttending: friends,
    friendsAttendingCount: friends.length,
    canManage: manager,
    attachments: await listEventAttachments(event.id),
  };
}
