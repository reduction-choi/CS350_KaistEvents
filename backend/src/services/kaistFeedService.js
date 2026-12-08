/**
 * KAIST portal notices + KAIST email feed.
 *  - Admin triggers (or the daily 00:00 KST schedule) run the Python crawler (kaistCrawler.js).
 *  - Only new items are fetched: the crawler stops at the first id we already know.
 *  - Emails matching the blocklist are never stored (only their id, to stop re-fetching).
 *  - Users read the feed through their own include/exclude keyword lists.
 */
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { db, isDuplicate } from '../db/pool.js';
import { now } from '../lib/clock.js';
import { iso, kstDate, kstMidnight } from '../lib/time.js';
import { FieldErrors, badRequest, conflict, notFound } from '../lib/errors.js';
import { isId, isString, len, parsePage } from '../lib/validate.js';
import { log } from '../lib/log.js';
import { IS_PRODUCTION } from '../config.js';
import { audit } from './auditService.js';
import { crawlerConfigured, runCrawler } from './kaistCrawler.js';

const SOURCES = { email: 'EMAIL', portal: 'PORTAL' };
const FIRST_RUN_MAX = Number(process.env.KAIST_SYNC_FIRST_RUN_MAX ?? 50);
const RUN_MAX = Number(process.env.KAIST_SYNC_MAX_PER_RUN ?? 200);
const KNOWN_ID_WINDOW = 500;
const MAX_ATTACHMENT_BYTES = Number(process.env.KAIST_ATTACHMENT_MAX_BYTES ?? 10 * 1024 * 1024);
const BACKFILL_PER_RUN = 20;
const PAGE_SIZE = 20;
const MAX_KEYWORDS = 30;

/* ------------------------------------------------------------ blocklist */

/** The crawling account's own address is always blocked (personal mail). */
export function builtInBlockedAddress() {
  const id = (process.env.KAIST_ID ?? '').trim().toLowerCase();
  if (!id) return null;
  return id.includes('@') ? id : `${id}@kaist.ac.kr`;
}

async function blockPatterns() {
  const rows = await db.q('SELECT pattern FROM email_blocklist');
  const patterns = rows.map((r) => r.pattern.trim().toLowerCase()).filter(Boolean);
  const own = builtInBlockedAddress();
  if (own) patterns.push(own);
  return patterns;
}

/** Returns the matching pattern if the sender or any recipient (name or address) contains it. */
export function blockedBy(mail, patterns) {
  const people = [mail.from, ...(mail.to ?? []), ...(mail.cc ?? [])].filter(Boolean);
  const values = people.flatMap((p) => [p.name, p.email]).filter(isString).map((v) => v.toLowerCase());
  return patterns.find((pattern) => values.some((v) => v.includes(pattern))) ?? null;
}

export async function listBlocklist() {
  const rows = await db.q(
    `SELECT b.*, u.name AS created_by_name FROM email_blocklist b LEFT JOIN users u ON u.id = b.created_by ORDER BY b.created_at`,
  );
  return {
    builtIn: builtInBlockedAddress(),
    items: rows.map((r) => ({ id: r.id, pattern: r.pattern, note: r.note, createdBy: r.created_by_name, createdAt: iso(r.created_at) })),
  };
}

export async function addBlockPattern(admin, body) {
  const pattern = isString(body?.pattern) ? body.pattern.trim() : '';
  const note = isString(body?.note) ? body.note.trim().slice(0, 300) : null;
  if (len(pattern) < 2 || len(pattern) > 254) {
    throw badRequest('Enter 2 to 254 characters.', { pattern: 'Enter an email address or name (2 to 254 characters).' });
  }
  const id = randomUUID();
  try {
    await db.q('INSERT INTO email_blocklist (id, pattern, note, created_by, created_at) VALUES (?, ?, ?, ?, ?)', [id, pattern, note || null, admin.id, now()]);
  } catch (error) {
    if (isDuplicate(error)) throw badRequest('Already on the list.', { pattern: 'This pattern is already on the blocklist.' });
    throw error;
  }
  // remove already-stored mails that the new rule would have blocked
  const removed = await purgeBlockedMails([pattern.toLowerCase()]);
  await audit(db, { actorId: admin.id, action: 'EMAIL_BLOCKLIST_ADD', targetType: 'EMAIL_BLOCKLIST', targetId: id, metadata: { pattern, removedItems: removed } });
  return { id, pattern, removedItems: removed };
}

export async function removeBlockPattern(admin, id) {
  if (!isId(id)) throw notFound();
  const row = await db.one('SELECT pattern FROM email_blocklist WHERE id = ?', [id]);
  if (!row) throw notFound();
  await db.q('DELETE FROM email_blocklist WHERE id = ?', [id]);
  await audit(db, { actorId: admin.id, action: 'EMAIL_BLOCKLIST_REMOVE', targetType: 'EMAIL_BLOCKLIST', targetId: id, metadata: { pattern: row.pattern } });
  return { status: 'REMOVED' };
}

/** Stored emails only keep the sender, so a new rule can only be applied to senders here. */
async function purgeBlockedMails(patterns) {
  let removed = 0;
  for (const pattern of patterns) {
    const like = `%${pattern.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
    const rows = await db.q(
      `SELECT id, external_id FROM external_items WHERE source = 'EMAIL' AND (LOWER(COALESCE(sender_email,'')) LIKE ? OR LOWER(COALESCE(sender_name,'')) LIKE ?)`,
      [like, like],
    );
    for (const row of rows) {
      await db.q('DELETE FROM external_items WHERE id = ?', [row.id]);
      await db.q(
        `INSERT INTO external_skipped (source, external_id, reason, created_at) VALUES ('EMAIL', ?, 'BLOCKED', ?) ON CONFLICT DO NOTHING`,
        [row.external_id, now()],
      );
      removed += 1;
    }
  }
  return removed;
}

/* ------------------------------------------------------------ ingestion */

const toDate = (value) => {
  if (!value) return null;
  const d = new Date(value);
  return Number.isFinite(d.getTime()) ? d : null;
};
const cut = (value, max) => (isString(value) ? value.slice(0, max) : null);

/** Reads downloaded files (paths inside the run's temp folder) into external_attachments. */
async function storeAttachments(itemId, attachments) {
  for (const a of attachments ?? []) {
    if (!a?.file || !Number.isInteger(a.index)) continue;
    const data = await readFile(a.file);
    await db.q(
      `INSERT INTO external_attachments (id, item_id, position, name, mime_type, byte_size, data, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (item_id, position) DO NOTHING`,
      [randomUUID(), itemId, a.index, cut(a.name, 300) || `attachment-${a.index + 1}`, cut(a.mimeType, 150), data.length, data, now()],
    );
  }
  await db.q('UPDATE external_items SET attachments_fetched = 1 WHERE id = ?', [itemId]);
}

const attachmentMeta = (list) => JSON.stringify((list ?? []).map((a) => ({
  name: cut(a.name, 300), size: a.size ?? null, mimeType: cut(a.mimeType, 150), skipped: a.skipped ?? null,
})));

async function ingestEmail(items) {
  const patterns = await blockPatterns();
  let added = 0;
  let blocked = 0;
  for (const mail of items) {
    if (!mail?.id) continue;
    // the crawler already drops blocklisted mail content; the backend checks again
    if (mail.blocked || blockedBy(mail, patterns)) {
      await db.q(
        `INSERT INTO external_skipped (source, external_id, reason, created_at) VALUES ('EMAIL', ?, 'BLOCKED', ?) ON CONFLICT DO NOTHING`,
        [String(mail.id), now()],
      );
      blocked += 1;
      continue;
    }
    const rows = await db.q(
      `INSERT INTO external_items (id, source, external_id, title, body_text, body_html, sender_name, sender_email,
                                   recipient_count, attachments, posted_at, fetched_at)
       VALUES (?, 'EMAIL', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (source, external_id) DO NOTHING
       RETURNING id`,
      [
        randomUUID(), String(mail.id), cut(mail.subject, 500) || '(no subject)', cut(mail.body_text, 500_000),
        cut(mail.body_html, 1_000_000), cut(mail.from?.name, 200), cut(mail.from?.email, 254),
        (mail.to?.length ?? 0) + (mail.cc?.length ?? 0), attachmentMeta(mail.attachments),
        toDate(mail.receivedAt) ?? toDate(mail.sentAt), now(),
      ],
    );
    if (rows[0]) {
      added += 1;
      await storeAttachments(rows[0].id, mail.attachments);
    }
  }
  return { added, blocked };
}

/** Attachments downloaded for mails stored before files were collected. */
async function ingestBackfill(attachmentsFor) {
  for (const [externalId, attachments] of Object.entries(attachmentsFor ?? {})) {
    if (!attachments) continue; // detail call failed: try again next run
    const item = await db.one(`SELECT id FROM external_items WHERE source = 'EMAIL' AND external_id = ?`, [externalId]);
    if (!item) continue;
    await db.q('UPDATE external_items SET attachments = ? WHERE id = ?', [attachmentMeta(attachments), item.id]);
    await storeAttachments(item.id, attachments);
  }
}

async function ingestPortal(items) {
  let added = 0;
  for (const post of items) {
    if (!post?.id) continue;
    const existed = await db.one(`SELECT 1 AS x FROM external_items WHERE source = 'PORTAL' AND external_id = ?`, [String(post.id)]);
    await db.q(
      `INSERT INTO external_items (id, source, external_id, title, url, sender_name, board_name, department,
                                   attachments, pinned, posted_at, fetched_at)
       VALUES (?, 'PORTAL', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (source, external_id) DO UPDATE SET title = EXCLUDED.title, url = EXCLUDED.url,
         board_name = EXCLUDED.board_name, pinned = EXCLUDED.pinned`,
      [
        randomUUID(), String(post.id), cut(post.title, 500) || '(untitled)', cut(post.url, 500), cut(post.writer, 200),
        cut(post.boardName, 200), cut(post.department, 200),
        JSON.stringify(post.attachmentCount ? [{ count: Number(post.attachmentCount) }] : []),
        post.pinned ? 1 : 0, toDate(post.postedAt), now(),
      ],
    );
    if (!existed) added += 1;
  }
  return { added, blocked: 0 };
}

async function knownIds(source) {
  const rows = await db.q(
    `(SELECT external_id FROM external_items WHERE source = ? ORDER BY fetched_at DESC LIMIT ?)
     UNION
     (SELECT external_id FROM external_skipped WHERE source = ? ORDER BY created_at DESC LIMIT ?)`,
    [source, KNOWN_ID_WINDOW, source, KNOWN_ID_WINDOW],
  );
  return rows.map((r) => r.external_id);
}

/* ------------------------------------------------------------ runs */

let active = null; // single crawler at a time (one browser, one SSO login)

/** Starts a sync in the background and returns the created run rows. */
export async function startSync({ sources, trigger, actorId = null }) {
  const keys = [...new Set(sources)].filter((s) => SOURCES[s]);
  if (!keys.length) throw badRequest('Choose a source.');
  if (!crawlerConfigured()) {
    throw conflict('CRAWLER_NOT_CONFIGURED', 'The KAIST account is not configured on the server (KAIST_ID, KAIST_PASSWORD, OTP_EMAIL, OTP_EMAIL_PASSWORD).');
  }
  if (active) throw conflict('SYNC_RUNNING', 'An update is already running. Wait until it finishes.');

  const runs = {};
  for (const key of keys) {
    const id = randomUUID();
    await db.q(
      `INSERT INTO external_sync_runs (id, source, trigger_kind, status, started_by, started_at) VALUES (?, ?, ?, 'RUNNING', ?, ?)`,
      [id, SOURCES[key], trigger, actorId, now()],
    );
    runs[key] = id;
  }
  if (actorId) {
    await audit(db, { actorId, action: 'KAIST_SYNC_START', targetType: 'KAIST_SYNC', targetId: Object.values(runs).join(','), metadata: { sources: keys } });
  }
  active = executeSync(keys, runs).finally(() => { active = null; });
  return { runs };
}

/** Test/diagnostic hook: resolves when the current sync (if any) has finished. */
export const waitForSync = () => active ?? Promise.resolve();

async function finishRun(id, status, counts = {}, error = null) {
  await db.q(
    `UPDATE external_sync_runs SET status = ?, scanned_count = ?, new_count = ?, blocked_count = ?, error = ?, finished_at = ? WHERE id = ?`,
    [status, counts.scanned ?? 0, counts.added ?? 0, counts.blocked ?? 0, error ? String(error).slice(0, 1000) : null, now(), id],
  );
}

async function executeSync(keys, runs) {
  let tempDir = null;
  try {
    const request = { sources: keys };
    for (const key of keys) {
      const ids = await knownIds(SOURCES[key]);
      request[key] = { knownIds: ids, maxNew: ids.length ? RUN_MAX : FIRST_RUN_MAX };
    }
    if (request.email) {
      tempDir = await mkdtemp(path.join(os.tmpdir(), 'kaist-attachments-'));
      const backfill = await db.q(
        `SELECT external_id FROM external_items WHERE source = 'EMAIL' AND attachments_fetched = 0
           AND jsonb_array_length(COALESCE(attachments, '[]'::jsonb)) > 0 ORDER BY posted_at DESC NULLS LAST LIMIT ?`,
        [BACKFILL_PER_RUN],
      );
      Object.assign(request.email, {
        blockPatterns: await blockPatterns(),
        attachmentDir: tempDir,
        maxAttachmentBytes: MAX_ATTACHMENT_BYTES,
        backfillIds: backfill.map((r) => r.external_id),
      });
    }
    const result = await runCrawler(request);
    for (const key of keys) {
      if (!result?.ok) {
        await finishRun(runs[key], 'FAILED', {}, result?.error ?? 'Crawler failed');
        continue;
      }
      const error = result.errors?.[key];
      const data = result.results?.[key];
      if (error || !data) {
        await finishRun(runs[key], 'FAILED', {}, error ?? 'No result');
        continue;
      }
      const counts = key === 'email' ? await ingestEmail(data.items ?? []) : await ingestPortal(data.items ?? []);
      if (key === 'email') await ingestBackfill(data.attachmentsFor);
      await finishRun(runs[key], 'SUCCESS', { scanned: data.scanned ?? data.items?.length ?? 0, ...counts });
      log('info', 'kaist_sync.done', { source: key, added: counts.added, blocked: counts.blocked });
    }
  } catch (error) {
    log('error', 'kaist_sync.failed', { error: error.message });
    for (const key of keys) {
      await finishRun(runs[key], 'FAILED', {}, error.message).catch(() => {});
    }
  } finally {
    // downloaded files (including any from mails we did not keep) never outlive the run
    if (tempDir) await rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
}

/** Runs left RUNNING by a restart can never finish. */
export async function markInterruptedRuns() {
  await db.q(
    `UPDATE external_sync_runs SET status = 'FAILED', error = 'Interrupted (server restarted)', finished_at = ? WHERE status = 'RUNNING'`,
    [now()],
  );
}

export function scheduleEnabled() {
  const setting = process.env.KAIST_SYNC_SCHEDULE ?? (IS_PRODUCTION ? 'on' : 'off');
  return setting === 'on' && crawlerConfigured();
}

const todayStartKst = () => kstMidnight(kstDate(now()));

function nextMidnightKst() {
  return new Date(todayStartKst().getTime() + 86_400_000);
}

/**
 * Daily update at 00:00 KST. Checked every minute; if the server was asleep at midnight
 * (e.g. Render free plan), the day's run happens as soon as it wakes up.
 */
export function startKaistScheduler() {
  if (!scheduleEnabled()) return () => {};
  const tick = async () => {
    try {
      if (active) return;
      const done = await db.one(
        `SELECT 1 AS x FROM external_sync_runs WHERE trigger_kind = 'SCHEDULED' AND started_at >= ? LIMIT 1`,
        [todayStartKst()],
      );
      if (!done) await startSync({ sources: ['email', 'portal'], trigger: 'SCHEDULED' });
    } catch (error) {
      log('error', 'kaist_sync.schedule_failed', { error: error.message });
    }
  };
  const first = setTimeout(tick, 15_000);
  const timer = setInterval(tick, 60_000);
  first.unref?.();
  timer.unref?.();
  return () => { clearTimeout(first); clearInterval(timer); };
}

export async function syncStatus() {
  const rows = await db.q(
    `SELECT r.*, u.name AS started_by_name FROM external_sync_runs r LEFT JOIN users u ON u.id = r.started_by
      ORDER BY r.started_at DESC LIMIT 20`,
  );
  const counts = await db.q(`SELECT source, COUNT(*)::int AS n, MAX(fetched_at) AS last FROM external_items GROUP BY source`);
  return {
    configured: crawlerConfigured(),
    scheduleEnabled: scheduleEnabled(),
    nextScheduledAt: scheduleEnabled() ? nextMidnightKst().toISOString() : null,
    running: Boolean(active),
    itemCounts: Object.fromEntries(counts.map((c) => [c.source, { count: c.n, lastFetchedAt: iso(c.last) }])),
    runs: rows.map((r) => ({
      id: r.id, source: r.source, trigger: r.trigger_kind, status: r.status, startedBy: r.started_by_name,
      scanned: r.scanned_count, added: r.new_count, blocked: r.blocked_count, error: r.error,
      startedAt: iso(r.started_at), finishedAt: iso(r.finished_at),
    })),
  };
}

/** Admin safety valve: remove a stored item and never fetch it again. */
export async function removeItem(admin, id) {
  if (!isId(id)) throw notFound();
  const item = await db.one('SELECT id, source, external_id, title FROM external_items WHERE id = ?', [id]);
  if (!item) throw notFound();
  await db.q('DELETE FROM external_items WHERE id = ?', [id]);
  await db.q(
    `INSERT INTO external_skipped (source, external_id, reason, created_at) VALUES (?, ?, 'REMOVED', ?) ON CONFLICT DO NOTHING`,
    [item.source, item.external_id, now()],
  );
  await audit(db, { actorId: admin.id, action: 'KAIST_FEED_REMOVE', targetType: 'EXTERNAL_ITEM', targetId: id, metadata: { source: item.source } });
  return { status: 'REMOVED' };
}

/* ------------------------------------------------------------ preferences */

function cleanKeywords(value, field, errors) {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) { errors.add(field, 'Provide a list of keywords.'); return undefined; }
  const seen = new Set();
  const out = [];
  for (const raw of value) {
    const keyword = isString(raw) ? raw.trim() : '';
    if (!keyword) continue;
    if (len(keyword) > 50) { errors.add(field, 'Keywords may be at most 50 characters.'); return undefined; }
    const key = keyword.toLowerCase();
    if (!seen.has(key)) { seen.add(key); out.push(keyword); }
  }
  if (out.length > MAX_KEYWORDS) { errors.add(field, `At most ${MAX_KEYWORDS} keywords.`); return undefined; }
  return out;
}

const parseList = (value) => (Array.isArray(value) ? value : typeof value === 'string' ? JSON.parse(value) : []);

export async function getPreferences(user) {
  const row = await db.one('SELECT * FROM feed_preferences WHERE user_id = ?', [user.id]);
  return {
    includeKeywords: row ? parseList(row.include_keywords) : [],
    excludeKeywords: row ? parseList(row.exclude_keywords) : [],
  };
}

export async function savePreferences(user, body) {
  const errors = new FieldErrors();
  const include = cleanKeywords(body?.includeKeywords, 'includeKeywords', errors);
  const exclude = cleanKeywords(body?.excludeKeywords, 'excludeKeywords', errors);
  errors.throwIfAny();
  const current = await getPreferences(user);
  await db.q(
    `INSERT INTO feed_preferences (user_id, include_keywords, exclude_keywords, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT (user_id) DO UPDATE SET include_keywords = EXCLUDED.include_keywords,
       exclude_keywords = EXCLUDED.exclude_keywords, updated_at = EXCLUDED.updated_at`,
    [user.id, JSON.stringify(include ?? current.includeKeywords), JSON.stringify(exclude ?? current.excludeKeywords), now()],
  );
  return getPreferences(user);
}

/* ------------------------------------------------------------ reading */

const HAYSTACK = `LOWER(COALESCE(i.title,'') || ' ' || COALESCE(i.body_text,'') || ' ' || COALESCE(i.sender_name,'')
  || ' ' || COALESCE(i.board_name,'') || ' ' || COALESCE(i.department,''))`;
const likePattern = (keyword) => `%${keyword.toLowerCase().replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;

function serializeItem(row, full = false) {
  const attachments = parseList(row.attachments);
  const base = {
    id: row.id,
    source: row.source,
    title: row.title,
    url: row.url,
    senderName: row.sender_name,
    senderEmail: row.source === 'EMAIL' ? row.sender_email : null,
    boardName: row.board_name,
    department: row.department,
    recipientCount: row.recipient_count,
    pinned: Boolean(row.pinned),
    postedAt: iso(row.posted_at),
    fetchedAt: iso(row.fetched_at),
    attachmentCount: row.source === 'PORTAL' ? (attachments[0]?.count ?? 0) : attachments.length,
  };
  if (!full) {
    return { ...base, snippet: row.body_text ? row.body_text.replace(/\s+/g, ' ').slice(0, 220) : null };
  }
  return { ...base, bodyText: row.body_text, bodyHtml: row.body_html, attachments: row.source === 'EMAIL' ? attachments : [] };
}

/**
 * Feed for a user. Distinct filters AND together: source, search text, the user's
 * whitelist (any include keyword must appear) and blacklist (no exclude keyword may appear).
 * `all=true` ignores the user's keyword lists.
 */
export async function listFeed(user, query) {
  const where = [];
  const params = [];
  const source = String(query.source ?? '').toUpperCase();
  if (source === 'EMAIL' || source === 'PORTAL') { where.push('i.source = ?'); params.push(source); }
  const q = isString(query.q) ? query.q.trim() : '';
  if (q) { where.push(`${HAYSTACK} LIKE ?`); params.push(likePattern(q)); }
  const prefs = await getPreferences(user);
  const applyPrefs = query.all !== 'true';
  if (applyPrefs && prefs.includeKeywords.length) {
    where.push(`${HAYSTACK} LIKE ANY (ARRAY[?])`);
    params.push(prefs.includeKeywords.map(likePattern));
  }
  if (applyPrefs && prefs.excludeKeywords.length) {
    where.push(`NOT (${HAYSTACK} LIKE ANY (ARRAY[?]))`);
    params.push(prefs.excludeKeywords.map(likePattern));
  }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const page = parsePage(query.page);
  const total = Number((await db.one(`SELECT COUNT(*) AS n FROM external_items i ${clause}`, params)).n);
  const rows = await db.q(
    `SELECT i.* FROM external_items i ${clause} ORDER BY i.posted_at DESC NULLS LAST, i.id LIMIT ? OFFSET ?`,
    [...params, PAGE_SIZE, (page - 1) * PAGE_SIZE],
  );
  return {
    items: rows.map((r) => serializeItem(r)),
    page,
    pageSize: PAGE_SIZE,
    total,
    totalPages: Math.ceil(total / PAGE_SIZE),
    filtersApplied: applyPrefs && Boolean(prefs.includeKeywords.length || prefs.excludeKeywords.length),
  };
}

export async function getItem(id) {
  if (!isId(id)) throw notFound();
  const row = await db.one('SELECT * FROM external_items WHERE id = ?', [id]);
  if (!row) throw notFound();
  const item = serializeItem(row, true);
  if (row.source === 'EMAIL') {
    const files = await db.q(
      'SELECT id, position, name, mime_type, byte_size FROM external_attachments WHERE item_id = ? ORDER BY position', [id],
    );
    const byPosition = new Map(files.map((f) => [Number(f.position), f]));
    item.attachments = item.attachments.map((meta, index) => {
      const file = byPosition.get(index);
      return file
        ? { id: file.id, name: file.name, size: file.byte_size, mimeType: file.mime_type, downloadable: true }
        : { id: null, name: meta.name, size: meta.size, mimeType: meta.mimeType, downloadable: false, reason: meta.skipped ?? (row.attachments_fetched ? 'unavailable' : 'pending') };
    });
  }
  return item;
}

/** File bytes of a stored email attachment. */
export async function getAttachment(itemId, attachmentId) {
  if (!isId(itemId) || !isId(attachmentId)) throw notFound();
  const file = await db.one(
    'SELECT name, mime_type, byte_size, data FROM external_attachments WHERE id = ? AND item_id = ?', [attachmentId, itemId],
  );
  if (!file) throw notFound();
  return file;
}
