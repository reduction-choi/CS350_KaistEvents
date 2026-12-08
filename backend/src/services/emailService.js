import { randomUUID } from 'node:crypto';
import nodemailer from 'nodemailer';
import { db } from '../db/pool.js';
import { now } from '../lib/clock.js';
import { APP_BASE_URL, MAIL_FROM, SMTP_URL } from '../config.js';
import { formatKst, iso } from '../lib/time.js';
import { log } from '../lib/log.js';
import { notFound, conflict } from '../lib/errors.js';
import { isId, parsePage } from '../lib/validate.js';

/* ------------------------------------------------------------------ adapters */

/**
 * In-memory email sink used when SMTP_URL is not configured (REQ-QUAL-08).
 * Messages are kept only in process memory; bodies are never written to logs (REQ-SEC-03).
 */
export function createSinkAdapter() {
  const outbox = [];
  return {
    name: 'sink',
    outbox,
    failNext: 0,
    async send(message) {
      if (this.failNext > 0) {
        this.failNext -= 1;
        throw new Error('Simulated provider failure');
      }
      const id = `sink-${randomUUID()}`;
      outbox.push({ id, ...message, acceptedAt: now().toISOString() });
      if (outbox.length > 500) outbox.shift();
      return { messageId: id };
    },
  };
}

/** SMTP adapter over TLS (REQ-COM-02). */
export function createSmtpAdapter(url = SMTP_URL) {
  const transport = nodemailer.createTransport(url);
  return {
    name: 'smtp',
    async send({ to, subject, text }) {
      const info = await transport.sendMail({ from: MAIL_FROM, to, subject, text });
      return { messageId: info.messageId };
    },
  };
}

let adapter = SMTP_URL ? createSmtpAdapter() : createSinkAdapter();
export const getEmailAdapter = () => adapter;
export function setEmailAdapter(next) {
  adapter = next;
}

/* ------------------------------------------------------------------ queue */

/**
 * Creates (at most) one durable job per recipient + trigger id (REQ-MAIL-08/09).
 * Call inside the same transaction as the triggering change.
 */
export async function enqueueEmail(tx, job) {
  const at = now();
  const due = job.dueAt ?? at;
  await tx.q(
    `INSERT INTO email_jobs
       (id, recipient_email, recipient_user_id, trigger_id, kind, subject, text_body, event_id, enrollment_id,
        schedule_revision, ref_id, status, attempts, due_at, next_attempt_at, expires_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', 0, ?, ?, ?, ?, ?)
     ON CONFLICT (recipient_email, trigger_id) DO NOTHING`,
    [
      randomUUID(), job.to, job.userId ?? null, job.triggerId, job.kind, job.subject.slice(0, 255),
      withFooter(job.text), job.eventId ?? null, job.enrollmentId ?? null, job.scheduleRevision ?? null,
      job.refId ?? null, due, due, job.expiresAt ?? null, at, at,
    ],
  );
}

function withFooter(text) {
  return `${text}\n\n--\nKAIST Events sends notifications by email only. This message was sent automatically.`;
}

export const eventLink = (eventId) => `${APP_BASE_URL}/events/${eventId}`;

export function eventHeader(event) {
  return `Event: ${event.title}\nWhen: ${formatKst(event.start_at)} – ${formatKst(event.end_at)}`;
}

/**
 * Meeting-link line for mails that go only to Registered students (registration, promotion,
 * reminders). Waitlisted students never get the link (client decision #2).
 */
export function meetingLinkLine(event) {
  if (event.mode === 'IN_PERSON') return '';
  return event.meeting_url
    ? `\nMeeting link: ${event.meeting_url}`
    : '\nMeeting link: the organizer has not shared it yet. You will be emailed when it is added.';
}

/** Suppresses unsent reminders matching the filter. */
export async function suppressReminders(tx, { eventId, enrollmentId }) {
  if (enrollmentId) {
    await tx.q(
      `UPDATE email_jobs SET status = 'SUPPRESSED', updated_at = ? WHERE enrollment_id = ? AND kind = 'REMINDER' AND status = 'PENDING'`,
      [now(), enrollmentId],
    );
  } else if (eventId) {
    await tx.q(
      `UPDATE email_jobs SET status = 'SUPPRESSED', updated_at = ? WHERE event_id = ? AND kind = 'REMINDER' AND status = 'PENDING'`,
      [now(), eventId],
    );
  }
}

/**
 * Placeholder in a queued reminder, replaced when the mail is sent with the event's meeting link
 * as it is then: reminders are queued days ahead and the link may be added or changed meanwhile.
 */
export const MEETING_LINK_PLACEHOLDER = '[[meeting-link]]';

/** Fills reminder placeholders from the current event row (mode, meeting_url). */
export function renderReminderText(text, event) {
  return text.split(MEETING_LINK_PLACEHOLDER).join(event ? meetingLinkLine(event) : '');
}

/** 24h and 1h reminders for a Registered enrollment; past reminder times are omitted (REQ-MAIL-04/05/07). */
export async function queueReminders(tx, { enrollmentId, user, event }) {
  const start = new Date(event.start_at).getTime();
  const current = now().getTime();
  for (const [label, hours] of [['24h', 24], ['1h', 1]]) {
    const dueAt = new Date(start - hours * 3_600_000);
    if (dueAt.getTime() <= current) continue;
    await enqueueEmail(tx, {
      to: user.email,
      userId: user.id,
      triggerId: `reminder:${enrollmentId}:${event.schedule_revision}:${label}`,
      kind: 'REMINDER',
      subject: `Reminder: ${event.title} starts in ${hours === 24 ? '24 hours' : '1 hour'}`,
      text: `This is a reminder that you are registered for an upcoming event.\n\n${eventHeader(event)}${MEETING_LINK_PLACEHOLDER}\n\nDetails: ${eventLink(event.id)}`,
      dueAt,
      eventId: event.id,
      enrollmentId,
      scheduleRevision: event.schedule_revision,
      expiresAt: new Date(start),
    });
  }
}

/* ------------------------------------------------------------------ worker */

const RETRY_DELAYS_MIN = [1, 4, 10]; // cumulative ≈ 1, 5, 15 minutes after the first failure
const LEASE_MS = 5 * 60_000;

/** 'OK', 'SUPPRESSED' or 'DISCARDED'; for an OK reminder also the current event row (`event`). */
async function eligibility(job) {
  const current = now();
  if (job.expires_at && new Date(job.expires_at) <= current) {
    return { verdict: job.kind === 'CODE' ? 'DISCARDED' : 'SUPPRESSED' };
  }
  if (job.kind === 'FRIEND_REQUEST') {
    const request = await db.one(
      `SELECT fr.status, s.status AS sender_status, r.status AS recipient_status
         FROM friend_requests fr JOIN users s ON s.id = fr.sender_id JOIN users r ON r.id = fr.recipient_id
        WHERE fr.id = ?`,
      [job.ref_id],
    );
    if (!request || request.status !== 'PENDING' || request.sender_status !== 'ACTIVE') return { verdict: 'SUPPRESSED' };
  }
  if (job.kind === 'REMINDER') {
    const row = await db.one(
      `SELECT en.status, e.state, e.deleted_at, e.schedule_revision, e.start_at, e.mode, e.meeting_url
         FROM enrollments en JOIN events e ON e.id = en.event_id WHERE en.id = ?`,
      [job.enrollment_id],
    );
    if (
      !row
      || row.status !== 'REGISTERED'
      || row.deleted_at
      || ['CANCELLED', 'COMPLETED'].includes(row.state)
      || Number(row.schedule_revision) !== Number(job.schedule_revision)
      || new Date(row.start_at) <= current
    ) return { verdict: 'SUPPRESSED' };
    return { verdict: 'OK', event: row };
  }
  return { verdict: 'OK' };
}

/** Dispatches due jobs once. Returns the number of processed jobs. */
export async function processDueEmails(limit = 50) {
  const current = now();
  const due = await db.q(
    `SELECT * FROM email_jobs WHERE status = 'PENDING' AND next_attempt_at <= ? ORDER BY next_attempt_at, id LIMIT ?`,
    [current, limit],
  );
  let processed = 0;
  for (const job of due) {
    // claim with a lease so a crashed worker's job is retried later (REQ-QUAL-01)
    const claim = await db.q(
      `UPDATE email_jobs SET next_attempt_at = ?, updated_at = ? WHERE id = ? AND status = 'PENDING' AND next_attempt_at <= ?`,
      [new Date(current.getTime() + LEASE_MS), current, job.id, current],
    );
    if (claim.affectedRows !== 1) continue;
    processed += 1;
    const { verdict, event } = await eligibility(job);
    if (verdict !== 'OK') {
      await db.q(`UPDATE email_jobs SET status = ?, updated_at = ? WHERE id = ?`, [verdict, now(), job.id]);
      continue;
    }
    try {
      const text = job.kind === 'REMINDER' ? renderReminderText(job.text_body, event) : job.text_body;
      const result = await adapter.send({ to: job.recipient_email, subject: job.subject, text });
      await db.q(
        `UPDATE email_jobs SET status = 'SENT', attempts = attempts + 1, sent_at = ?, provider_message_id = ?, last_error = NULL, updated_at = ? WHERE id = ?`,
        [now(), String(result?.messageId ?? '').slice(0, 255) || null, now(), job.id],
      );
      log('info', 'email.sent', { jobId: job.id, kind: job.kind });
    } catch (error) {
      const attempts = Number(job.attempts) + 1;
      const delay = RETRY_DELAYS_MIN[attempts - 1];
      const message = String(error?.message ?? 'Send failed').slice(0, 500);
      if (delay === undefined) {
        await db.q(
          `UPDATE email_jobs SET status = 'FAILED', attempts = ?, last_error = ?, updated_at = ? WHERE id = ?`,
          [attempts, message, now(), job.id],
        );
        log('warn', 'email.failed', { jobId: job.id, kind: job.kind, attempts });
      } else {
        await db.q(
          `UPDATE email_jobs SET attempts = ?, last_error = ?, next_attempt_at = ?, updated_at = ? WHERE id = ?`,
          [attempts, message, new Date(now().getTime() + delay * 60_000), now(), job.id],
        );
        log('warn', 'email.retry_scheduled', { jobId: job.id, kind: job.kind, attempts });
      }
    }
  }
  return processed;
}

/* ------------------------------------------------------------------ admin */

export async function listEmailJobs(query) {
  const page = parsePage(query.page);
  const where = [];
  const params = [];
  if (query.status) { where.push('status = ?'); params.push(String(query.status)); }
  if (query.kind) { where.push('kind = ?'); params.push(String(query.kind)); }
  if (query.recipient) { where.push('recipient_email = ?'); params.push(String(query.recipient).toLowerCase()); }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = Number((await db.one(`SELECT COUNT(*) AS n FROM email_jobs ${clause}`, params)).n);
  const rows = await db.q(
    `SELECT id, recipient_email, trigger_id, kind, subject, status, attempts, due_at, next_attempt_at, expires_at,
            last_error, sent_at, created_at
       FROM email_jobs ${clause} ORDER BY created_at DESC, id LIMIT 50 OFFSET ?`,
    [...params, (page - 1) * 50],
  );
  return {
    items: rows.map((r) => ({
      id: r.id,
      recipientEmail: r.recipient_email,
      triggerId: r.trigger_id,
      kind: r.kind,
      // code emails: never expose the subject/body that could reveal a secret
      subject: r.kind === 'CODE' ? 'Verification code' : r.subject,
      status: r.status,
      attempts: Number(r.attempts),
      dueAt: iso(r.due_at),
      expiresAt: iso(r.expires_at),
      lastError: r.last_error,
      sentAt: iso(r.sent_at),
      createdAt: iso(r.created_at),
      retryable: r.status === 'FAILED' && (!r.expires_at || new Date(r.expires_at) > now()),
    })),
    page,
    pageSize: 50,
    total,
    totalPages: Math.ceil(total / 50),
  };
}

/** Retry a Failed, nonexpired job without creating a new trigger (REQ-MAIL-12). */
export async function retryEmailJob(id) {
  if (!isId(id)) throw notFound();
  const job = await db.one(`SELECT * FROM email_jobs WHERE id = ?`, [id]);
  if (!job) throw notFound();
  if (job.status !== 'FAILED') throw conflict('NOT_FAILED', 'Only failed jobs can be retried.');
  if (job.expires_at && new Date(job.expires_at) <= now()) throw conflict('EXPIRED', 'This job has expired.');
  await db.q(
    `UPDATE email_jobs SET status = 'PENDING', attempts = 0, next_attempt_at = ?, last_error = NULL, updated_at = ? WHERE id = ?`,
    [now(), now(), id],
  );
  return job;
}
