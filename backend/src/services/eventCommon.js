import { iso } from '../lib/time.js';
import { cancellationCutoff } from '../lib/time.js';

export const CATEGORIES = [
  'ACADEMIC', 'CAREER', 'CLUB', 'SPORTS', 'CULTURE', 'SOCIAL', 'SEMINAR', 'WORKSHOP', 'COMPETITION', 'OTHER',
];
export const LANGUAGES = ['ENGLISH', 'KOREAN', 'ENGLISH_KOREAN', 'OTHER'];
export const MODES = ['IN_PERSON', 'ONLINE', 'HYBRID'];

export const EVENT_SELECT = `
  SELECT e.*, o.name AS organization_name, o.type AS organization_type, o.affiliation_id AS organization_affiliation_id,
         o.active AS organization_active, o.contact_email AS organization_contact_email,
         (SELECT COUNT(*) FROM enrollments x WHERE x.event_id = e.id AND x.status = 'REGISTERED') AS registered_count,
         (SELECT COUNT(*) FROM enrollments x WHERE x.event_id = e.id AND x.status = 'WAITLISTED') AS waitlisted_count
    FROM events e JOIN organizations o ON o.id = e.organization_id`;

/**
 * State as of `at`, applying deadline/end guards even if the background worker has not run
 * yet (REQ-EVENT-11/12, REQ-PERF-05).
 */
export function effectiveState(event, at) {
  if (['DRAFT', 'CANCELLED', 'COMPLETED'].includes(event.state)) return event.state;
  const t = at.getTime();
  if (event.end_at && new Date(event.end_at).getTime() <= t) return 'COMPLETED';
  if (event.registration_deadline && new Date(event.registration_deadline).getTime() <= t) return 'REGISTRATION_CLOSED';
  return event.state;
}

/** New registration is accepted strictly before deadline and start (REQ-REG-01). */
export function acceptsRegistration(event, at) {
  return effectiveState(event, at) === 'PUBLISHED'
    && !event.deleted_at
    && at < new Date(event.registration_deadline)
    && at < new Date(event.start_at);
}

/**
 * Short location for cards, lists, friends' activity and snapshots. It never contains the
 * meeting URL: that link is only shown to Registered students (client decision #2).
 */
export function locationText(event) {
  const parts = [];
  if (event.mode !== 'ONLINE' && event.venue) parts.push(event.venue);
  if (event.mode === 'ONLINE' || event.mode === 'HYBRID') parts.push('Online');
  return parts.join(' · ');
}

export const imageUrl = (id) => (id ? `/api/images/${id}` : null);

/** Alt text for an uploaded image; organizers may leave it blank (client decision #8). */
export function imageAltText(event) {
  if (!event.image_id) return null;
  return event.image_alt || `Event image for ${event.title}`;
}

/** Contact address shown to students: the event's own, otherwise the organization's. */
export const contactEmailFor = (event) => event.contact_email || event.organization_contact_email || null;

/** Registration closes at the event start when the organizer sets no separate deadline. */
export const defaultRegistrationDeadline = (event) => event.registration_deadline ?? event.start_at ?? null;

export function capacityInfo(event) {
  const registered = Number(event.registered_count ?? 0);
  const unlimited = Boolean(event.unlimited);
  const capacity = unlimited ? null : event.capacity;
  return {
    registeredCount: registered,
    capacity,
    unlimited,
    freeSeats: unlimited || capacity == null ? null : Math.max(0, capacity - registered),
  };
}

/**
 * Explicit availability text for students (REQ-UI-06): Open, Full, Registration Closed,
 * Completed, Cancelled.
 */
export function availability(event, at) {
  if (event.deleted_at) return 'DELETED';
  const state = effectiveState(event, at);
  if (state === 'CANCELLED') return 'CANCELLED';
  if (state === 'COMPLETED') return 'COMPLETED';
  if (state === 'DRAFT') return 'DRAFT';
  if (!acceptsRegistration(event, at)) return 'REGISTRATION_CLOSED';
  const { unlimited, freeSeats } = capacityInfo(event);
  return unlimited || freeSeats > 0 ? 'OPEN' : 'FULL';
}

export function serializeEventCard(event, at) {
  return {
    id: event.id,
    title: event.title,
    organization: { id: event.organization_id, name: event.organization_name },
    startAt: iso(event.start_at),
    endAt: iso(event.end_at),
    registrationDeadline: iso(event.registration_deadline),
    category: event.category,
    language: event.language,
    languageLabel: event.language_label,
    mode: event.mode,
    location: locationText(event),
    imageUrl: imageUrl(event.image_id),
    imageAlt: imageAltText(event),
    state: effectiveState(event, at),
    availability: availability(event, at),
    ...capacityInfo(event),
  };
}

/** Full editable representation used by organizer/admin editors. */
export function serializeEventForEditor(event, questions, at) {
  return {
    id: event.id,
    organization: { id: event.organization_id, name: event.organization_name, active: Boolean(event.organization_active) },
    title: event.title,
    description: event.description,
    category: event.category,
    tags: event.tags,
    language: event.language,
    languageLabel: event.language_label,
    mode: event.mode,
    venue: event.venue,
    meetingUrl: event.meeting_url,
    capacity: event.capacity,
    unlimited: Boolean(event.unlimited),
    startAt: iso(event.start_at),
    endAt: iso(event.end_at),
    registrationDeadline: iso(event.registration_deadline),
    contactEmail: event.contact_email,
    organizationContactEmail: event.organization_contact_email ?? null,
    contactText: event.contact_text,
    imageId: event.image_id,
    imageUrl: imageUrl(event.image_id),
    imageAlt: event.image_alt,
    state: effectiveState(event, at),
    storedState: event.state,
    revision: Number(event.revision),
    formLocked: Boolean(event.form_locked),
    publishedAt: iso(event.published_at),
    cancelledAt: iso(event.cancelled_at),
    cancellationReason: event.cancellation_reason,
    deletedAt: iso(event.deleted_at),
    deletionReason: event.deletion_reason,
    createdAt: iso(event.created_at),
    updatedAt: iso(event.updated_at),
    cancellationCutoff: event.start_at ? cancellationCutoff(event.start_at).toISOString() : null,
    waitlistedCount: Number(event.waitlisted_count ?? 0),
    availability: availability(event, at),
    questions: questions.map(serializeQuestion),
    ...capacityInfo(event),
  };
}

export function serializeQuestion(q) {
  return {
    id: q.id,
    position: Number(q.position),
    label: q.label,
    type: q.type,
    required: Boolean(q.required),
    options: q.options ? (typeof q.options === 'string' ? JSON.parse(q.options) : q.options) : [],
  };
}

export async function loadQuestions(tx, eventId) {
  return tx.q('SELECT * FROM registration_questions WHERE event_id = ? ORDER BY position, id', [eventId]);
}

/** Snapshot retained for past history after completion (REQ-HIST-09). */
export function completedSnapshot(event) {
  return {
    title: event.title,
    organizationName: event.organization_name,
    startAt: iso(event.start_at),
    endAt: iso(event.end_at),
    location: locationText(event),
  };
}
