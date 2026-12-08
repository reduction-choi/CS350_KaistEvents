/**
 * Files organizers attach to an event (agenda, poster, forms...). Stored in the database.
 * Anyone who can see the event can download them; only its organizer or an Admin can change them.
 */
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { db } from '../db/pool.js';
import { now } from '../lib/clock.js';
import { iso } from '../lib/time.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import { isId } from '../lib/validate.js';
import { effectiveState } from './eventCommon.js';
import { requireActiveAssignment } from './organizationService.js';
import { audit } from './auditService.js';

export const MAX_EVENT_ATTACHMENT_BYTES = Number(process.env.EVENT_ATTACHMENT_MAX_BYTES ?? 10 * 1024 * 1024);
export const MAX_EVENT_ATTACHMENTS = 5;
const ALLOWED_EXTENSIONS = new Set([
  'pdf', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'hwp', 'hwpx', 'txt', 'csv', 'zip',
]);

/** Plain file name without folders or control characters. */
function cleanName(original) {
  const base = path.basename(String(original ?? '').replace(/\\/g, '/'));
  const name = base.replace(/[\u0000-\u001f\u007f"<>|]/g, '').trim().slice(0, 300);
  return name || 'attachment';
}

export async function listEventAttachments(eventId) {
  const rows = await db.q(
    'SELECT id, name, mime_type, byte_size, created_at FROM event_attachments WHERE event_id = ? ORDER BY created_at, id', [eventId],
  );
  return rows.map((r) => ({ id: r.id, name: r.name, size: r.byte_size, mimeType: r.mime_type, createdAt: iso(r.created_at) }));
}

async function loadEditableEvent(actor, eventId) {
  if (!isId(eventId)) throw notFound();
  const event = await db.one('SELECT * FROM events WHERE id = ?', [eventId]);
  if (!event || event.deleted_at) throw notFound();
  if (!actor.asAdmin) await requireActiveAssignment(db, actor.user, event.organization_id);
  if (['COMPLETED', 'CANCELLED'].includes(effectiveState(event, now()))) {
    throw conflict('READ_ONLY', 'Completed and cancelled events are read-only.');
  }
  return event;
}

export async function uploadEventAttachment(actor, eventId, file) {
  const event = await loadEditableEvent(actor, eventId);
  if (!file?.buffer?.length) throw badRequest('Choose a file.', { attachment: 'Choose a file to attach.' });
  const name = cleanName(file.originalname);
  const extension = name.includes('.') ? name.split('.').pop().toLowerCase() : '';
  if (!ALLOWED_EXTENSIONS.has(extension)) {
    throw badRequest('This file type is not allowed.', {
      attachment: 'Allowed: PDF, images, Word/Excel/PowerPoint, HWP, TXT, CSV, ZIP.',
    });
  }
  if (file.buffer.length > MAX_EVENT_ATTACHMENT_BYTES) {
    throw badRequest('File too large.', { attachment: `Files may be at most ${Math.round(MAX_EVENT_ATTACHMENT_BYTES / 1048576)} MB.` });
  }
  const count = Number((await db.one('SELECT COUNT(*) AS n FROM event_attachments WHERE event_id = ?', [event.id])).n);
  if (count >= MAX_EVENT_ATTACHMENTS) {
    throw badRequest('Too many files.', { attachment: `An event can have at most ${MAX_EVENT_ATTACHMENTS} attachments.` });
  }
  const id = randomUUID();
  await db.q(
    `INSERT INTO event_attachments (id, event_id, name, mime_type, byte_size, data, uploaded_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, event.id, name, String(file.mimetype ?? '').slice(0, 150) || null, file.buffer.length, file.buffer, actor.user.id, now()],
  );
  await audit(db, { actorId: actor.user.id, action: 'EVENT_ATTACHMENT_ADD', targetType: 'EVENT', targetId: event.id, metadata: { name } });
  return listEventAttachments(event.id);
}

export async function deleteEventAttachment(actor, eventId, attachmentId) {
  const event = await loadEditableEvent(actor, eventId);
  if (!isId(attachmentId)) throw notFound();
  const row = await db.one('SELECT name FROM event_attachments WHERE id = ? AND event_id = ?', [attachmentId, event.id]);
  if (!row) throw notFound();
  await db.q('DELETE FROM event_attachments WHERE id = ?', [attachmentId]);
  await audit(db, { actorId: actor.user.id, action: 'EVENT_ATTACHMENT_REMOVE', targetType: 'EVENT', targetId: event.id, metadata: { name: row.name } });
  return listEventAttachments(event.id);
}

/**
 * Download for anyone who can see the event: drafts only for its organizer/Admins; cancelled
 * events also for students who had enrolled (REQ-HIST-06); nothing for deleted events.
 */
export async function getEventAttachment(viewer, eventId, attachmentId) {
  if (!isId(eventId) || !isId(attachmentId)) throw notFound();
  const event = await db.one('SELECT id, organization_id, state, deleted_at FROM events WHERE id = ?', [eventId]);
  if (!event || event.deleted_at) throw notFound();
  const manager = viewer.isAdmin || Boolean(await db.one(
    `SELECT 1 AS x FROM organizer_assignments WHERE user_id = ? AND organization_id = ? AND status = 'ACTIVE'`,
    [viewer.id, event.organization_id],
  ));
  if (event.state === 'DRAFT' && !manager) throw notFound();
  if (event.state === 'CANCELLED' && !manager) {
    const enrolled = await db.one('SELECT 1 AS x FROM enrollments WHERE user_id = ? AND event_id = ?', [viewer.id, event.id]);
    if (!enrolled) throw notFound();
  }
  const file = await db.one(
    'SELECT name, mime_type, byte_size, data FROM event_attachments WHERE id = ? AND event_id = ?', [attachmentId, event.id],
  );
  if (!file) throw notFound();
  return file;
}

/**
 * Sends a stored file as a download. Always application/octet-stream + attachment, so a
 * stored HTML/SVG file can never run in this site's origin.
 */
export function sendDownload(res, file) {
  const fallback = file.name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  res.set('Content-Type', 'application/octet-stream');
  res.set('Content-Disposition', `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(file.name)}`);
  res.set('Content-Length', String(file.data.length));
  res.send(file.data);
}
