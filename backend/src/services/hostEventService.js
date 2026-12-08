import { randomUUID } from 'node:crypto';
import { db, transaction } from '../db/pool.js';
import { now } from '../lib/clock.js';
import { formatKst, iso } from '../lib/time.js';
import { FieldErrors, badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { isEmail, isHttpsUrl, isId, isString, len, listParam, optionalText, parseInstant, parsePage } from '../lib/validate.js';
import {
  CATEGORIES, EVENT_SELECT, LANGUAGES, MODES, completedSnapshot, defaultRegistrationDeadline, effectiveState, loadQuestions,
  locationText, serializeEventForEditor,
} from './eventCommon.js';
import { requireActiveAssignment } from './organizationService.js';
import { listEventAttachments } from './eventAttachmentService.js';
import { audit } from './auditService.js';
import { enqueueEmail, eventHeader, eventLink, queueReminders, suppressReminders } from './emailService.js';
import { cancelAllForEvent, promoteWaitlist } from './enrollmentService.js';

/* ------------------------------------------------------------ field mapping */

const FIELD_COLUMNS = {
  title: 'title',
  description: 'description',
  category: 'category',
  tags: 'tags',
  language: 'language',
  languageLabel: 'language_label',
  mode: 'mode',
  venue: 'venue',
  meetingUrl: 'meeting_url',
  capacity: 'capacity',
  unlimited: 'unlimited',
  startAt: 'start_at',
  endAt: 'end_at',
  registrationDeadline: 'registration_deadline',
  contactEmail: 'contact_email',
  contactText: 'contact_text',
  imageId: 'image_id',
  imageAlt: 'image_alt',
};

/** Critical fields trigger participant email (Appendix A "Critical change", REQ-EVENT-18). */
const CRITICAL = ['start_at', 'end_at', 'mode', 'venue', 'meeting_url', 'language', 'language_label', 'description',
  'contact_email', 'contact_text', 'registration_deadline'];

const LABELS = {
  start_at: 'Start', end_at: 'End', mode: 'Mode', venue: 'Venue', meeting_url: 'Meeting URL', language: 'Language',
  language_label: 'Language label', description: 'Description', contact_email: 'Contact email', contact_text: 'Contact',
  registration_deadline: 'Registration deadline', title: 'Title', capacity: 'Capacity', unlimited: 'Unlimited capacity',
  category: 'Category', tags: 'Tags', image_id: 'Image', image_alt: 'Image description',
};

function textField(body, key, max, errors, out) {
  if (!(key in body)) return;
  const value = optionalText(body[key]);
  if (value === undefined) { errors.add(key, 'Invalid value.'); return; }
  if (value && len(value) > max) { errors.add(key, `At most ${max} characters.`); return; }
  out[FIELD_COLUMNS[key]] = value;
}

/** Parses only provided fields; type and length checks apply even to drafts. */
function parseEventFields(body, errors) {
  const out = {};
  if ('title' in body) {
    const title = isString(body.title) ? body.title.trim() : '';
    if (!title || len(title) > 160) errors.add('title', 'Title must be 1 to 160 characters.');
    out.title = title;
  }
  textField(body, 'description', 10000, errors, out);
  textField(body, 'tags', 200, errors, out);
  textField(body, 'languageLabel', 50, errors, out);
  textField(body, 'venue', 300, errors, out);
  textField(body, 'contactText', 500, errors, out);
  textField(body, 'imageAlt', 200, errors, out);
  for (const [key, allowed] of [['category', CATEGORIES], ['language', LANGUAGES], ['mode', MODES]]) {
    if (!(key in body)) continue;
    const value = body[key] || null;
    if (value !== null && !allowed.includes(value)) errors.add(key, 'Choose a valid option.');
    else out[key] = value;
  }
  if ('meetingUrl' in body) {
    const url = optionalText(body.meetingUrl);
    if (url === undefined || (url && !isHttpsUrl(url))) errors.add('meetingUrl', 'Enter a valid HTTPS meeting URL.');
    else out.meeting_url = url;
  }
  if ('contactEmail' in body) {
    const email = optionalText(body.contactEmail);
    if (email === undefined || (email && !isEmail(email))) errors.add('contactEmail', 'Enter a valid email address.');
    else out.contact_email = email;
  }
  if ('unlimited' in body) {
    if (typeof body.unlimited !== 'boolean') errors.add('unlimited', 'Invalid value.');
    else out.unlimited = body.unlimited ? 1 : 0;
  }
  if ('capacity' in body) {
    const cap = body.capacity;
    if (cap === null || cap === '') out.capacity = null;
    else if (typeof cap !== 'number' || !Number.isInteger(cap) || cap < 1 || cap > 10000) {
      errors.add('capacity', 'Capacity must be a whole number from 1 to 10000.');
    } else out.capacity = cap;
  }
  for (const key of ['startAt', 'endAt', 'registrationDeadline']) {
    if (!(key in body)) continue;
    const value = parseInstant(body[key]);
    if (value === undefined) errors.add(key, 'Enter a valid date and time between 2000 and 2100.');
    else out[FIELD_COLUMNS[key]] = value;
  }
  if ('imageId' in body) {
    if (body.imageId === null || body.imageId === '') out.image_id = null;
    else if (!isId(body.imageId)) errors.add('imageId', 'Upload an image.');
    else out.image_id = body.imageId;
  }
  return out;
}

const t = (value) => (value ? new Date(value).getTime() : null);

/**
 * Full publication validation (REQ-EVENT-03..09).
 * Optional at publication (client decision #8 and team review, Dec 2026):
 *  - image and image description: without an image the default banner is shown;
 *  - meeting URL for online/hybrid events: it can be added later, and adding it emails participants;
 *  - contact email: the organization's contact email is used when blank;
 *  - registration deadline: publish() fills in the event start when blank.
 * Values that are given are still checked.
 */
async function validatePublishable(tx, ev, errors) {
  if (!ev.title || len(ev.title) > 160) errors.add('title', 'Title must be 1 to 160 characters.');
  if (!ev.description) errors.add('description', 'Description is required.');
  if (!CATEGORIES.includes(ev.category)) errors.add('category', 'Choose a category.');
  if (!LANGUAGES.includes(ev.language)) errors.add('language', 'Choose a language.');
  if (ev.language === 'OTHER' && !ev.language_label) errors.add('languageLabel', 'Name the language.');
  if (!MODES.includes(ev.mode)) errors.add('mode', 'Choose in-person, online or hybrid.');
  if ((ev.mode === 'IN_PERSON' || ev.mode === 'HYBRID') && !ev.venue) errors.add('venue', 'A venue is required for in-person and hybrid events.');
  if (ev.meeting_url && !isHttpsUrl(ev.meeting_url)) errors.add('meetingUrl', 'Enter a valid HTTPS meeting URL.');
  if (!ev.unlimited && !(Number.isInteger(ev.capacity) && ev.capacity >= 1 && ev.capacity <= 10000)) {
    errors.add('capacity', 'Enter a capacity from 1 to 10000 or choose Unlimited.');
  }
  if (!ev.start_at) errors.add('startAt', 'Start date and time are required.');
  if (!ev.end_at) errors.add('endAt', 'End date and time are required.');
  if (ev.start_at && ev.end_at && t(ev.start_at) >= t(ev.end_at)) errors.add('endAt', 'The end must be after the start.');
  if (ev.registration_deadline && ev.start_at && t(ev.registration_deadline) > t(ev.start_at)) {
    errors.add('registrationDeadline', 'The registration deadline must be no later than the event start.');
  }
  if (ev.contact_email && !isEmail(ev.contact_email)) errors.add('contactEmail', 'Enter a valid email address.');
  if (!ev.contact_email && !ev.organization_contact_email) {
    errors.add('contactEmail', 'Your organization has no contact email on file, so enter one here.');
  }
  if (ev.image_id && !(await tx.one('SELECT id FROM images WHERE id = ?', [ev.image_id]))) errors.add('imageId', 'Upload the image again.');
}

/* ------------------------------------------------------------ authorization */

async function lockEvent(tx, id) {
  if (!isId(id)) throw notFound();
  const event = await tx.one(`${EVENT_SELECT} WHERE e.id = ? FOR UPDATE OF e`, [id]);
  if (!event) throw notFound();
  return event;
}

/** Admins have global authority; organizers need an ACTIVE assignment (BR-04, REQ-ORG-15). */
async function authorize(tx, actor, event, { needOrgActive = false } = {}) {
  if (actor.asAdmin) return;
  await requireActiveAssignment(tx, actor.user, event.organization_id);
  if (needOrgActive && !event.organization_active) {
    throw forbidden('This organization is inactive; events cannot be published or edited.', 'ORGANIZATION_INACTIVE');
  }
}

async function editorView(tx, id) {
  const event = await tx.one(`${EVENT_SELECT} WHERE e.id = ?`, [id]);
  const questions = await loadQuestions(tx, id);
  const view = serializeEventForEditor(event, questions, now());
  view.activeEnrollmentCount = view.registeredCount + view.waitlistedCount;
  view.attachments = await listEventAttachments(id);
  return view;
}

function checkRevision(event, body) {
  if (Number(body?.revision) !== Number(event.revision)) {
    throw conflict('STALE_REVISION', 'This event was changed by someone else. Review the current data before saving.', {
      currentRevision: Number(event.revision),
    });
  }
}

/* ------------------------------------------------------------ queries */

export async function listOrganizationEvents(actor, organizationId) {
  if (!actor.asAdmin) await requireActiveAssignment(db, actor.user, organizationId);
  const at = now();
  const rows = await db.q(`${EVENT_SELECT} WHERE e.organization_id = ? AND NOT (e.state = 'DRAFT' AND e.deleted_at IS NOT NULL)
    ORDER BY e.start_at IS NULL, e.start_at DESC, e.id`, [organizationId]);
  return {
    items: rows.map((e) => ({
      id: e.id,
      title: e.title,
      state: effectiveState(e, at),
      deleted: Boolean(e.deleted_at),
      startAt: iso(e.start_at),
      endAt: iso(e.end_at),
      location: locationText(e),
      registeredCount: Number(e.registered_count),
      waitlistedCount: Number(e.waitlisted_count),
      capacity: e.unlimited ? null : e.capacity,
      unlimited: Boolean(e.unlimited),
      revision: Number(e.revision),
    })),
  };
}

export async function listAllEvents(query) {
  const at = now();
  const where = [];
  const params = [];
  if (isString(query.q) && query.q.trim()) {
    where.push('(LOWER(e.title) LIKE ? OR LOWER(o.name) LIKE ?)');
    const like = `%${query.q.trim().toLowerCase()}%`;
    params.push(like, like);
  }
  const states = listParam(query.state).filter((s) => ['DRAFT', 'PUBLISHED', 'REGISTRATION_CLOSED', 'COMPLETED', 'CANCELLED'].includes(s));
  if (states.length) { where.push('e.state IN (?)'); params.push(states); }
  if (query.includeDeleted !== 'true') where.push('e.deleted_at IS NULL');
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const page = parsePage(query.page);
  const total = Number((await db.one(`SELECT COUNT(*) AS n FROM events e JOIN organizations o ON o.id = e.organization_id ${clause}`, params)).n);
  const rows = await db.q(`${EVENT_SELECT} ${clause} ORDER BY e.created_at DESC, e.id LIMIT 20 OFFSET ?`, [...params, (page - 1) * 20]);
  return {
    items: rows.map((e) => ({
      id: e.id,
      title: e.title,
      organization: { id: e.organization_id, name: e.organization_name },
      state: effectiveState(e, at),
      deleted: Boolean(e.deleted_at),
      startAt: iso(e.start_at),
      registeredCount: Number(e.registered_count),
      waitlistedCount: Number(e.waitlisted_count),
    })),
    page,
    pageSize: 20,
    total,
    totalPages: Math.ceil(total / 20),
  };
}

export async function getEventForHost(actor, id) {
  if (!isId(id)) throw notFound();
  const event = await db.one(`${EVENT_SELECT} WHERE e.id = ?`, [id]);
  if (!event || (event.deleted_at && event.state === 'DRAFT')) throw notFound();
  await authorize(db, actor, event);
  return editorView(db, id);
}

/* ------------------------------------------------------------ create / update */

export async function createDraft(actor, body) {
  const organizationId = body?.organizationId;
  const assignment = await requireActiveAssignment(db, actor.user, organizationId);
  if (!assignment.organization_active) throw forbidden('This organization is inactive.', 'ORGANIZATION_INACTIVE');
  const errors = new FieldErrors();
  const fields = parseEventFields(body ?? {}, errors);
  if (!fields.title) errors.add('title', 'A title is required to save a draft.');
  errors.throwIfAny();
  const id = randomUUID();
  await transaction(async (tx) => {
    const columns = Object.keys(fields);
    const at = now();
    await tx.q(
      `INSERT INTO events (id, organization_id, creator_id, state, revision, schedule_revision, created_at, updated_at${columns.map((c) => `, ${c}`).join('')})
       VALUES (?, ?, ?, 'DRAFT', 1, 1, ?, ?${columns.map(() => ', ?').join('')})`,
      [id, organizationId, actor.user.id, at, at, ...columns.map((c) => fields[c])],
    );
  });
  return editorView(db, id);
}

function diff(before, after) {
  const changes = {};
  for (const column of Object.values(FIELD_COLUMNS)) {
    if (!(column in after)) continue;
    const a = before[column] instanceof Date ? t(before[column]) : before[column] ?? null;
    const b = after[column] instanceof Date ? t(after[column]) : after[column] ?? null;
    const same = column === 'unlimited' ? Boolean(a) === Boolean(b) : String(a) === String(b);
    if (!same) changes[column] = { before: before[column] ?? null, after: after[column] ?? null };
  }
  return changes;
}

/**
 * A deadline equal to the start means "until the event starts" (the default when left blank):
 * when only the start moves, the deadline moves with it. A deadline the organizer changes in the
 * same request, or one set apart from the start, is left alone.
 */
export function followStartWithDeadline(event, patch) {
  if (!('start_at' in patch) || !patch.start_at || !event.start_at || !event.registration_deadline) return;
  if (t(event.registration_deadline) !== t(event.start_at)) return;
  const deadlineUntouched = !('registration_deadline' in patch)
    || (patch.registration_deadline && t(patch.registration_deadline) === t(event.registration_deadline));
  if (deadlineUntouched) patch.registration_deadline = patch.start_at;
}

/**
 * "- Field: before → after" lines for the change email. The meeting URL itself goes only to
 * Registered students; waitlisted students are told that it changed (client decision #2).
 */
export function changeLines(columns, changes, { showMeetingUrl }) {
  return columns.map((c) => (c === 'meeting_url' && !showMeetingUrl
    ? `- ${LABELS[c]}: updated (the link is shared once you are registered)`
    : `- ${LABELS[c]}: ${displayValue(c, changes[c].before)} → ${displayValue(c, changes[c].after)}`));
}

function displayValue(column, value) {
  if (value === null || value === undefined || value === '') return '(none)';
  if (['start_at', 'end_at', 'registration_deadline'].includes(column)) return formatKst(value);
  const text = String(value);
  return text.length > 300 ? `${text.slice(0, 300)}…` : text;
}

export async function updateEvent(actor, id, body) {
  const result = await transaction(async (tx) => {
    const at = now();
    const event = await lockEvent(tx, id);
    if (event.deleted_at) throw notFound();
    const state = effectiveState(event, at);
    await authorize(tx, actor, event, { needOrgActive: state !== 'DRAFT' || !actor.asAdmin });
    checkRevision(event, body);
    if (['COMPLETED', 'CANCELLED'].includes(state)) {
      throw conflict('READ_ONLY', 'Completed and cancelled events are read-only.');
    }
    const errors = new FieldErrors();
    const patch = parseEventFields(body ?? {}, errors);
    errors.throwIfAny();
    if (state !== 'DRAFT' && 'registration_deadline' in patch && patch.registration_deadline === null) {
      // a published event always needs a deadline; blank means "until the event starts"
      patch.registration_deadline = defaultRegistrationDeadline({ start_at: patch.start_at ?? event.start_at });
    }
    followStartWithDeadline(event, patch);
    const changes = diff(event, patch);
    if (Object.keys(changes).length === 0) return { id, changed: false };

    if (state !== 'DRAFT') {
      // published edits: before start only (REQ-EVENT-13..17)
      if (at >= new Date(event.start_at)) throw conflict('EVENT_STARTED', 'Events cannot be edited after they start.');
      const merged = { ...event, ...patch };
      const errors2 = new FieldErrors();
      await validatePublishable(tx, merged, errors2);
      if (changes.start_at && t(merged.start_at) <= at.getTime()) errors2.add('startAt', 'The start cannot be in the past.');
      if (changes.end_at && t(merged.end_at) <= at.getTime()) errors2.add('endAt', 'The end cannot be in the past.');
      if (changes.registration_deadline) {
        if (state !== 'PUBLISHED' || t(event.registration_deadline) <= at.getTime()) {
          errors2.add('registrationDeadline', 'Registration has closed; the deadline can no longer change and registration cannot reopen.');
        } else if (t(merged.registration_deadline) <= at.getTime()) {
          errors2.add('registrationDeadline', 'The deadline must be in the future.');
        }
      }
      if (merged.start_at && merged.registration_deadline && t(merged.start_at) < t(merged.registration_deadline)) {
        errors2.add('startAt', 'The start cannot be earlier than the registration deadline.');
      }
      const registered = Number(event.registered_count);
      if (!merged.unlimited && Number.isInteger(merged.capacity) && merged.capacity < registered) {
        errors2.add('capacity', `Capacity cannot be below the current Registered count (${registered}).`);
      }
      errors2.throwIfAny();
    }

    const columns = Object.keys(changes);
    const newRevision = Number(event.revision) + 1;
    const scheduleChanged = Boolean(changes.start_at) && state !== 'DRAFT';
    await tx.q(
      `UPDATE events SET ${columns.map((c) => `${c} = ?`).join(', ')}, revision = ?, schedule_revision = schedule_revision + ?, updated_at = ? WHERE id = ?`,
      [...columns.map((c) => patch[c]), newRevision, scheduleChanged ? 1 : 0, at, id],
    );
    await tx.q(
      'INSERT INTO event_revisions (event_id, revision, changed_by, changes, created_at) VALUES (?, ?, ?, ?, ?)',
      [id, newRevision, actor.user.id, JSON.stringify(changes), at],
    );
    if (state === 'DRAFT') return { id, changed: true };

    await audit(tx, {
      actorId: actor.user.id, action: 'EVENT_EDIT', targetType: 'EVENT', targetId: id,
      metadata: { revision: newRevision, fields: columns, asAdmin: Boolean(actor.asAdmin) },
    });
    const updated = await tx.one(`SELECT e.*, o.name AS organization_name FROM events e JOIN organizations o ON o.id = e.organization_id WHERE e.id = ?`, [id]);

    // critical change email with previous and new values (REQ-MAIL-02/03)
    const critical = columns.filter((c) => CRITICAL.includes(c));
    if (critical.length) {
      const recipients = await tx.q(
        `SELECT en.id, en.user_id, en.status, u.email FROM enrollments en JOIN users u ON u.id = en.user_id
          WHERE en.event_id = ? AND en.status IN ('REGISTERED','WAITLISTED')`,
        [id],
      );
      for (const r of recipients) {
        const lines = changeLines(critical, changes, { showMeetingUrl: r.status === 'REGISTERED' });
        await enqueueEmail(tx, {
          to: r.email,
          userId: r.user_id,
          triggerId: `event:${id}:rev:${newRevision}`,
          kind: 'EVENT_CHANGE',
          eventId: id,
          enrollmentId: r.id,
          subject: `Event updated: ${updated.title}`,
          text: `The organizer changed important details (revision ${newRevision}).\n\n${lines.join('\n')}\n\n${eventHeader(updated)}\n\nCurrent details: ${eventLink(id)}`,
        });
      }
    }
    // stale reminders are suppressed and recomputed from the new schedule revision (REQ-MAIL-07)
    if (scheduleChanged) {
      await suppressReminders(tx, { eventId: id });
      const registered = await tx.q(
        `SELECT en.id, u.id AS user_id, u.email FROM enrollments en JOIN users u ON u.id = en.user_id
          WHERE en.event_id = ? AND en.status = 'REGISTERED'`,
        [id],
      );
      for (const r of registered) {
        await queueReminders(tx, { enrollmentId: r.id, user: { id: r.user_id, email: r.email }, event: updated });
      }
    }
    // more seats go to the waitlist first (REQ-EVENT-16, REQ-REG-18)
    if (changes.capacity || changes.unlimited) await promoteWaitlist(tx, updated);
    return { id, changed: true };
  });
  return editorView(db, result.id);
}

/* ------------------------------------------------------------ questions */

/** Replace the question set before the first enrollment (REQ-FORM-01..04). */
export async function saveQuestions(actor, id, body) {
  const input = Array.isArray(body?.questions) ? body.questions : null;
  if (!input) throw badRequest('Provide a questions list.');
  const errors = new FieldErrors();
  if (input.length > 10) errors.add('questions', 'At most ten questions.');
  const cleaned = input.slice(0, 10).map((q, index) => {
    const key = `questions.${index}`;
    const label = isString(q?.label) ? q.label.trim() : '';
    if (!label || len(label) > 200) errors.add(`${key}.label`, 'Label must be 1 to 200 characters.');
    if (!['SHORT_TEXT', 'SINGLE_CHOICE'].includes(q?.type)) errors.add(`${key}.type`, 'Choose Short text or Single choice.');
    let options = null;
    if (q?.type === 'SINGLE_CHOICE') {
      options = Array.isArray(q.options) ? q.options.map((o) => (isString(o) ? o.trim() : '')) : [];
      const distinct = new Set(options);
      if (options.length < 2 || options.length > 10 || options.some((o) => !o || len(o) > 100) || distinct.size !== options.length) {
        errors.add(`${key}.options`, 'Provide 2 to 10 distinct, nonempty options of at most 100 characters.');
      }
    }
    return { id: isId(q?.id) ? q.id : null, label, type: q?.type, required: q?.required === true, options };
  });
  errors.throwIfAny();
  await transaction(async (tx) => {
    const event = await lockEvent(tx, id);
    if (event.deleted_at) throw notFound();
    const state = effectiveState(event, now());
    await authorize(tx, actor, event, { needOrgActive: true });
    if (event.form_locked) throw conflict('FORM_LOCKED', 'Questions are locked because someone has already enrolled.');
    if (['COMPLETED', 'CANCELLED'].includes(state)) throw conflict('READ_ONLY', 'This event is read-only.');
    const existing = new Set((await loadQuestions(tx, id)).map((q) => q.id));
    const keep = new Set();
    for (const [position, q] of cleaned.entries()) {
      const qid = q.id && existing.has(q.id) ? q.id : randomUUID();
      keep.add(qid);
      await tx.q(
        `INSERT INTO registration_questions (id, event_id, position, label, type, required, options) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET position = EXCLUDED.position, label = EXCLUDED.label, type = EXCLUDED.type, required = EXCLUDED.required, options = EXCLUDED.options`,
        [qid, id, position, q.label, q.type, q.required ? 1 : 0, q.options ? JSON.stringify(q.options) : null],
      );
    }
    for (const old of existing) {
      if (!keep.has(old)) await tx.q('DELETE FROM registration_questions WHERE id = ?', [old]);
    }
  });
  return editorView(db, id);
}

/* ------------------------------------------------------------ lifecycle */

export async function publish(actor, id, body) {
  await transaction(async (tx) => {
    const at = now();
    const event = await lockEvent(tx, id);
    if (event.deleted_at) throw notFound();
    await authorize(tx, actor, event, { needOrgActive: true });
    if (!event.organization_active) throw forbidden('This organization is inactive.', 'ORGANIZATION_INACTIVE');
    checkRevision(event, body);
    if (event.state !== 'DRAFT') throw conflict('NOT_DRAFT', 'Only drafts can be published.');
    const deadlineDefaulted = !event.registration_deadline && Boolean(event.start_at);
    if (deadlineDefaulted) event.registration_deadline = defaultRegistrationDeadline(event);
    const errors = new FieldErrors();
    await validatePublishable(tx, event, errors);
    if (event.start_at && t(event.start_at) <= at.getTime()) errors.add('startAt', 'The start must be in the future.');
    if (event.registration_deadline && t(event.registration_deadline) <= at.getTime()) {
      errors.add('registrationDeadline', 'The registration deadline must be later than now.');
    }
    errors.throwIfAny('The event cannot be published yet. Fix the highlighted fields.');
    await tx.q(
      `UPDATE events SET state = 'PUBLISHED', published_at = ?, registration_deadline = ?, revision = revision + 1, updated_at = ? WHERE id = ?`,
      [at, event.registration_deadline, at, id],
    );
    await audit(tx, { actorId: actor.user.id, action: 'EVENT_PUBLISH', targetType: 'EVENT', targetId: id });
  });
  return editorView(db, id);
}

function reasonOrThrow(body) {
  const reason = optionalText(body?.reason);
  const errors = new FieldErrors();
  if (!reason || len(reason) > 1000) errors.add('reason', 'Enter a reason of 1 to 1000 characters.');
  if (body?.confirm !== true) errors.add('confirm', 'Confirm this action.');
  errors.throwIfAny();
  return reason;
}

/** Event-wide cancellation (REQ-EVENT-19/20, REQ-ADMIN-09). */
export async function cancelEvent(actor, id, body) {
  const reason = reasonOrThrow(body);
  await transaction(async (tx) => {
    const at = now();
    const event = await lockEvent(tx, id);
    if (event.deleted_at) throw notFound();
    await authorize(tx, actor, event);
    const state = effectiveState(event, at);
    if (!['PUBLISHED', 'REGISTRATION_CLOSED'].includes(state)) {
      throw conflict('NOT_CANCELLABLE', 'Only published or registration-closed events can be cancelled before they end.');
    }
    await tx.q(
      `UPDATE events SET state = 'CANCELLED', cancelled_at = ?, cancelled_by = ?, cancellation_reason = ?, revision = revision + 1, updated_at = ? WHERE id = ?`,
      [at, actor.user.id, reason, at, id],
    );
    const affected = await cancelAllForEvent(tx, event, {
      triggerSuffix: 'cancelled',
      subject: `Event cancelled: ${event.title}`,
      text: `This event has been cancelled by the organizer.\nReason: ${reason}\n\n${eventHeader(event)}\n\nDetails: ${eventLink(id)}`,
    });
    await audit(tx, {
      actorId: actor.user.id, action: 'EVENT_CANCEL', targetType: 'EVENT', targetId: id, reason,
      metadata: { affectedEnrollments: affected, asAdmin: Boolean(actor.asAdmin) },
    });
  });
  return editorView(db, id);
}

/** Organizers may delete their own drafts only (REQ-EVENT-22). */
export async function deleteDraft(actor, id, body) {
  if (body?.confirm !== true) throw badRequest('Confirm deletion.', { confirm: 'Confirm this action.' });
  await transaction(async (tx) => {
    const event = await lockEvent(tx, id);
    if (event.deleted_at) throw notFound();
    await authorize(tx, actor, event);
    if (event.state !== 'DRAFT') throw conflict('NOT_DRAFT', 'Published events cannot be deleted by organizers.');
    await tx.q('UPDATE events SET deleted_at = ?, deleted_by = ? WHERE id = ?', [now(), actor.user.id, id]);
  });
  return { status: 'DELETED' };
}

/**
 * Admin soft deletion (REQ-ADMIN-10..12): active events are cancelled first with email;
 * completed/cancelled outcomes are preserved; a tombstone snapshot is retained.
 */
export async function adminDeleteEvent(admin, id, body) {
  const reason = reasonOrThrow(body);
  await transaction(async (tx) => {
    const at = now();
    const event = await lockEvent(tx, id);
    if (event.deleted_at) throw conflict('ALREADY_DELETED', 'This event is already deleted.');
    const state = effectiveState(event, at);
    let affected = 0;
    if (state === 'PUBLISHED' || state === 'REGISTRATION_CLOSED') {
      await tx.q(
        `UPDATE events SET state = 'CANCELLED', cancelled_at = ?, cancelled_by = ?, cancellation_reason = ? WHERE id = ?`,
        [at, admin.id, reason, id],
      );
      affected = await cancelAllForEvent(tx, event, {
        triggerSuffix: 'deleted',
        subject: `Event removed: ${event.title}`,
        text: `This event was removed by an administrator and your enrollment is cancelled.\nReason: ${reason}\n\n${eventHeader(event)}`,
      });
    } else if (state === 'COMPLETED' && event.state !== 'COMPLETED') {
      await tx.q('UPDATE events SET state = ? WHERE id = ?', ['COMPLETED', id]);
      await suppressReminders(tx, { eventId: id });
    }
    const snapshot = event.completed_snapshot ?? JSON.stringify(completedSnapshot(event));
    await tx.q(
      `UPDATE events SET deleted_at = ?, deleted_by = ?, deletion_reason = ?, completed_snapshot = ?, revision = revision + 1, updated_at = ? WHERE id = ?`,
      [at, admin.id, reason, typeof snapshot === 'string' ? snapshot : JSON.stringify(snapshot), at, id],
    );
    await audit(tx, {
      actorId: admin.id, action: 'EVENT_DELETE', targetType: 'EVENT', targetId: id, reason,
      metadata: { previousState: state, affectedEnrollments: affected, title: event.title },
    });
  });
  return { status: 'DELETED' };
}

/* ------------------------------------------------------------ participants */

/**
 * Registered / Waitlisted / Cancelled participant lists with answers for authorized
 * organizers and Admins (REQ-HOST-01..09). Read-only: no add/remove operation exists.
 */
export async function listParticipants(actor, id, query) {
  if (!isId(id)) throw notFound();
  const event = await db.one(`${EVENT_SELECT} WHERE e.id = ?`, [id]);
  if (!event || (event.deleted_at && event.state === 'DRAFT')) throw notFound();
  await authorize(db, actor, event);
  const status = ['REGISTERED', 'WAITLISTED', 'CANCELLED'].includes(query.status) ? query.status : 'REGISTERED';
  const statuses = status === 'CANCELLED' ? ['STUDENT_CANCELLED', 'EVENT_CANCELLED'] : [status];
  const order = status === 'REGISTERED' ? 'en.registered_at, en.id' : status === 'WAITLISTED' ? 'en.enqueued_at, en.id' : 'en.cancelled_at DESC, en.id';
  const page = parsePage(query.page);
  const total = Number((await db.one(`SELECT COUNT(*) AS n FROM enrollments en WHERE en.event_id = ? AND en.status IN (?)`, [id, statuses])).n);
  const rows = await db.q(
    `SELECT en.*, u.name, u.email, u.status AS account_status FROM enrollments en JOIN users u ON u.id = en.user_id
      WHERE en.event_id = ? AND en.status IN (?) ORDER BY ${order} LIMIT 50 OFFSET ?`,
    [id, statuses, (page - 1) * 50],
  );
  const answers = rows.length
    ? await db.q(
      `SELECT a.enrollment_id, a.question_id, a.value, q.label, q.position FROM enrollment_answers a
         JOIN registration_questions q ON q.id = a.question_id WHERE a.enrollment_id IN (?) ORDER BY q.position`,
      [rows.map((r) => r.id)],
    )
    : [];
  const at = now();
  return {
    event: {
      id: event.id,
      title: event.title,
      organization: { id: event.organization_id, name: event.organization_name },
      state: effectiveState(event, at),
      deleted: Boolean(event.deleted_at),
      startAt: iso(event.start_at),
      endAt: iso(event.end_at),
      registeredCount: Number(event.registered_count),
      waitlistedCount: Number(event.waitlisted_count),
      capacity: event.unlimited ? null : event.capacity,
      unlimited: Boolean(event.unlimited),
      readOnly: true,
    },
    status,
    items: rows.map((r, index) => ({
      enrollmentId: r.id,
      name: r.name,
      email: r.email,
      accountStatus: r.account_status,
      status: r.status,
      visibility: r.visibility,
      socialNote: r.visibility === 'PRIVATE' ? 'Private: not socially visible' : 'Public to friends',
      enqueuedAt: iso(r.enqueued_at),
      registeredAt: iso(r.registered_at),
      promotedAt: iso(r.promoted_at),
      cancelledAt: iso(r.cancelled_at),
      waitlistPosition: status === 'WAITLISTED' ? (page - 1) * 50 + index + 1 : null,
      answers: answers.filter((a) => a.enrollment_id === r.id).map((a) => ({ questionId: a.question_id, label: a.label, value: a.value })),
    })),
    page,
    pageSize: 50,
    total,
    totalPages: Math.ceil(total / 50),
  };
}
