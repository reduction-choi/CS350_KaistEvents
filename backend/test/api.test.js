/**
 * Integration tests for the SRS acceptance scenarios (Section 6.3, AT-01..AT-20).
 * They need a disposable LOCAL PostgreSQL database:
 *
 *   TEST_DATABASE_URL=postgresql://postgres:postgres@localhost:5432/ke_test npm test
 *
 * WARNING: every KAIST Events table in that database is dropped and recreated, so only
 * localhost URLs are accepted. Never point this at the real (Supabase) database.
 * Without TEST_DATABASE_URL these tests are skipped.
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { randomUUID, createHash, randomBytes } from 'node:crypto';

const TEST_URL = process.env.TEST_DATABASE_URL;
const skip = !TEST_URL && 'TEST_DATABASE_URL is not set';

let base;
let server;
let mods;
let current = new Date('2027-03-10T03:00:00.000Z'); // 12:00 KST
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64',
);
let passwordHash;
const PASSWORD = 'correct horse battery';

const setNow = (date) => { current = new Date(date); };
const advance = (ms) => { current = new Date(current.getTime() + ms); };
const at = (ms) => new Date(current.getTime() + ms).toISOString();

async function resetDatabase() {
  const host = new URL(TEST_URL).hostname;
  if (!['localhost', '127.0.0.1', '::1'].includes(host)) {
    throw new Error('TEST_DATABASE_URL must point to a local, disposable database.');
  }
  const pg = (await import('pg')).default;
  const client = new pg.Client({ connectionString: TEST_URL });
  await client.connect();
  // newest tables first: the KAIST feed and attachment tables must be dropped too, or rows
  // (e.g. email_blocklist patterns) survive into the next run and make it fail
  const tables = ['event_attachments', 'external_attachments', 'feed_preferences', 'email_blocklist', 'external_sync_runs',
    'external_skipped', 'external_items', 'audit_records', 'announcements', 'email_jobs', 'blocks', 'friendships', 'friend_requests',
    'enrollment_answers', 'enrollments', 'registration_questions', 'event_revisions', 'events', 'organizer_assignments',
    'organizer_applications', 'login_failures', 'verification_codes', 'sessions', 'users', 'organizations', 'images'];
  await client.query(`DROP TABLE IF EXISTS ${tables.join(', ')} CASCADE`);
  await client.end();
}

async function makeUser({ name = 'Student', email, admin = false } = {}) {
  const id = randomUUID();
  const address = email ?? `${name.toLowerCase().replace(/\s+/g, '.')}.${id.slice(0, 6)}@kaist.ac.kr`;
  await mods.db.q(
    `INSERT INTO users (id, email, password_hash, name, status, is_admin, default_visibility, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'ACTIVE', ?, 'PRIVATE', ?, ?)`,
    [id, address, passwordHash, name, admin ? 1 : 0, current, current],
  );
  return { id, email: address, name };
}

async function sessionCookie(userId) {
  const token = randomBytes(24).toString('base64url');
  const hash = createHash('sha256').update(token).digest('hex');
  await mods.db.q(
    'INSERT INTO sessions (token_hash, user_id, created_at, last_seen_at, fresh_auth_at) VALUES (?, ?, ?, ?, ?)',
    [hash, userId, current, current, current],
  );
  return `ke_sid=${token}`;
}

async function call(user, method, path, body, { cookie } = {}) {
  const headers = { 'X-Requested-With': 'KAISTEvents' };
  if (cookie) headers.Cookie = cookie;
  else if (user) headers.Cookie = await sessionCookie(user.id);
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${base}/api${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json, headers: res.headers };
}

async function uploadImage(user) {
  const form = new FormData();
  form.append('file', new Blob([PNG], { type: 'image/png' }), 'banner.png');
  const res = await fetch(`${base}/api/images`, {
    method: 'POST',
    headers: { 'X-Requested-With': 'KAISTEvents', Cookie: await sessionCookie(user.id) },
    body: form,
  });
  assert.equal(res.status, 201);
  return (await res.json()).id;
}

let admin;
async function makeOrganizer(orgName = `Org ${randomUUID().slice(0, 8)}`) {
  const organizer = await makeUser({ name: 'Organizer' });
  const org = await call(admin, 'POST', '/admin/organizations', { name: orgName, type: 'CLUB', contactEmail: 'club@kaist.ac.kr' });
  assert.equal(org.status, 201, JSON.stringify(org.body));
  const app = await call(organizer, 'POST', '/organizer-applications', { organizationId: org.body.id, justification: 'I am the president.' });
  assert.equal(app.status, 201);
  const approved = await call(admin, 'POST', `/admin/applications/${app.body.id}/approve`, { reason: 'ok' });
  assert.equal(approved.status, 200, JSON.stringify(approved.body));
  return { organizer, org: org.body };
}

async function publishEvent(organizer, org, overrides = {}, questions = null) {
  const imageId = await uploadImage(organizer);
  const draft = await call(organizer, 'POST', '/organizer/events', {
    organizationId: org.id,
    title: 'Test Event',
    description: 'Description',
    category: 'ACADEMIC',
    language: 'ENGLISH',
    mode: 'IN_PERSON',
    venue: 'E3-1 1501',
    capacity: 1,
    unlimited: false,
    startAt: at(3 * DAY),
    endAt: at(3 * DAY + 2 * HOUR),
    registrationDeadline: at(2 * DAY),
    contactEmail: 'club@kaist.ac.kr',
    imageId,
    imageAlt: 'Event banner',
    ...overrides,
  });
  assert.equal(draft.status, 201, JSON.stringify(draft.body));
  let revision = draft.body.revision;
  if (questions) {
    const q = await call(organizer, 'PUT', `/organizer/events/${draft.body.id}/questions`, { questions });
    assert.equal(q.status, 200, JSON.stringify(q.body));
  }
  const published = await call(organizer, 'POST', `/organizer/events/${draft.body.id}/publish`, { revision });
  assert.equal(published.status, 200, JSON.stringify(published.body));
  return published.body;
}

const emailsFor = (email, kind) => (kind
  ? mods.db.q('SELECT * FROM email_jobs WHERE recipient_email = ? AND kind = ? ORDER BY created_at, id', [email, kind])
  : mods.db.q('SELECT * FROM email_jobs WHERE recipient_email = ? ORDER BY created_at, id', [email]));

describe('KAIST Events API (PostgreSQL)', { skip }, () => {
  before(async () => {
    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = TEST_URL;
    // Never send real email from tests: values set here win over backend/.env.
    process.env.SMTP_URL = '';
    process.env.SMTP_USER = '';
    process.env.SMTP_PASSWORD = '';
    await resetDatabase();
    const pool = await import('../src/db/pool.js');
    const clock = await import('../src/lib/clock.js');
    const { createApp } = await import('../src/app.js');
    const email = await import('../src/services/emailService.js');
    const lifecycle = await import('../src/services/lifecycleService.js');
    const passwords = await import('../src/lib/passwords.js');
    clock.setClock(() => current);
    await pool.migrate();
    const sink = email.createSinkAdapter();
    email.setEmailAdapter(sink); // belt and braces: always the in-memory sink, never SMTP
    mods = { db: pool.db, pool, email, lifecycle, sink };
    passwordHash = await passwords.hashPassword(PASSWORD);
    const app = createApp();
    server = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
    base = `http://127.0.0.1:${server.address().port}`;
    admin = await makeUser({ name: 'Admin', admin: true });
  });

  after(async () => {
    await new Promise((resolve) => server?.close(resolve));
    await mods?.pool.closePool();
  });

  test('AT-01/02: signup domain rules, code verification, single account, reset revokes sessions', async () => {
    const other = await call(null, 'POST', '/auth/signup/request-code', { name: 'Kim', email: 'kim@gmail.com' });
    assert.equal(other.status, 400);
    const sub = await call(null, 'POST', '/auth/signup/request-code', { name: 'Kim', email: 'kim@mail.kaist.ac.kr' });
    assert.equal(sub.status, 400);

    const email = ' New.Student@KAIST.ac.kr ';
    const req = await call(null, 'POST', '/auth/signup/request-code', { name: 'New Student', email });
    assert.equal(req.status, 200);
    assert.equal(req.body.email, 'new.student@kaist.ac.kr');
    const resend = await call(null, 'POST', '/auth/signup/request-code', { name: 'New Student', email });
    assert.equal(resend.status, 429, 'resend within 60s is rejected');

    await mods.email.processDueEmails();
    const message = mods.sink.outbox.find((m) => m.to === 'new.student@kaist.ac.kr');
    const code = /code is (\d{6})/.exec(message.text)[1];
    const wrongCode = code === '000000' ? '111111' : '000000';

    const bad = await call(null, 'POST', '/auth/signup/complete', { email, code: wrongCode, password: 'short', consent: true });
    assert.equal(bad.status, 400);
    const noUser = await mods.db.one('SELECT id FROM users WHERE email = ?', ['new.student@kaist.ac.kr']);
    assert.equal(noUser, null, 'no account before valid verification');

    const ok = await call(null, 'POST', '/auth/signup/complete', { email, code, password: 'a very long passphrase', consent: true });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    assert.equal(ok.body.user.defaultVisibility, 'PRIVATE');
    assert.equal(ok.body.user.isAdmin, false);
    const reuse = await call(null, 'POST', '/auth/signup/complete', { email, code, password: 'a very long passphrase', consent: true });
    assert.equal(reuse.status, 400, 'code cannot be reused');

    // duplicate normalized email: still one account
    advance(61_000);
    const dup = await call(null, 'POST', '/auth/signup/request-code', { name: 'Again', email: 'NEW.student@kaist.ac.kr' });
    assert.equal(dup.status, 200);
    const count = await mods.db.one('SELECT COUNT(*) AS n FROM users WHERE email = ?', ['new.student@kaist.ac.kr']);
    assert.equal(Number(count.n), 1);

    // login, generic error, reset password invalidates the old session
    const wrong = await call(null, 'POST', '/auth/login', { email, password: 'nope nope nope' });
    assert.equal(wrong.status, 401);
    const unknown = await call(null, 'POST', '/auth/login', { email: 'ghost@kaist.ac.kr', password: 'nope nope nope' });
    assert.equal(unknown.status, 401);
    assert.equal(unknown.body.message, wrong.body.message);
    const login = await call(null, 'POST', '/auth/login', { email, password: 'a very long passphrase' });
    assert.equal(login.status, 200);
    const cookie = login.headers.get('set-cookie').split(';')[0];
    assert.match(login.headers.get('set-cookie'), /HttpOnly/i);
    assert.equal((await call(null, 'GET', '/auth/me', undefined, { cookie })).status, 200);

    advance(61_000);
    await call(null, 'POST', '/auth/recovery/request-code', { email });
    await mods.email.processDueEmails();
    const reset = [...mods.sink.outbox].reverse().find((m) => m.to === 'new.student@kaist.ac.kr' && /reset/.test(m.subject));
    const resetCode = /code is (\d{6})/.exec(reset.text)[1];
    const done = await call(null, 'POST', '/auth/recovery/reset', { email, code: resetCode, password: 'another long passphrase' });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.equal((await call(null, 'GET', '/auth/me', undefined, { cookie })).status, 401, 'old session rejected after reset');

    // CSRF header is required for state-changing requests
    const noHeader = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(noHeader.status, 403);
  });

  test('AUTH-05/10: code attempt limit and login cooldown', async () => {
    advance(10 * 60_000);
    const email = 'attempts@kaist.ac.kr';
    await call(null, 'POST', '/auth/signup/request-code', { name: 'Att', email });
    for (let i = 0; i < 5; i += 1) {
      const r = await call(null, 'POST', '/auth/signup/verify-code', { email, code: 'xxxxxx' });
      assert.equal(r.status, 400);
    }
    await mods.email.processDueEmails();
    const real = mods.sink.outbox.find((m) => m.to === email);
    const code = /code is (\d{6})/.exec(real.text)[1];
    const afterLock = await call(null, 'POST', '/auth/signup/verify-code', { email, code });
    assert.equal(afterLock.status, 400, 'invalidated after five wrong attempts');

    const user = await makeUser({ name: 'Cool' });
    for (let i = 0; i < 5; i += 1) await call(null, 'POST', '/auth/login', { email: user.email, password: 'wrong password!' });
    const blocked = await call(null, 'POST', '/auth/login', { email: user.email, password: PASSWORD });
    assert.equal(blocked.status, 429);
    advance(16 * 60_000);
    const okAgain = await call(null, 'POST', '/auth/login', { email: user.email, password: PASSWORD });
    assert.equal(okAgain.status, 200);
  });

  test('AT-03: concurrent approvals for one vacant organization assign exactly one organizer', async () => {
    const org = await call(admin, 'POST', '/admin/organizations', { name: 'Race Club', type: 'CLUB', contactEmail: 'race@kaist.ac.kr' });
    const dupName = await call(admin, 'POST', '/admin/organizations', { name: 'race club', type: 'CLUB', contactEmail: 'race@kaist.ac.kr' });
    assert.equal(dupName.status, 400, 'case-insensitive unique name');
    const a = await makeUser({ name: 'Applicant A' });
    const b = await makeUser({ name: 'Applicant B' });
    const appA = await call(a, 'POST', '/organizer-applications', { organizationId: org.body.id, justification: 'A' });
    const appB = await call(b, 'POST', '/organizer-applications', { organizationId: org.body.id, justification: 'B' });
    const results = await Promise.all([
      call(admin, 'POST', `/admin/applications/${appA.body.id}/approve`, {}),
      call(admin, 'POST', `/admin/applications/${appB.body.id}/approve`, {}),
    ]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
    const held = await mods.db.one(`SELECT COUNT(*) AS n FROM organizer_assignments WHERE organization_id = ? AND status <> 'REVOKED'`, [org.body.id]);
    assert.equal(Number(held.n), 1);
  });

  test('AT-04/05/19: organizer scope, publication validation, assignment suspension', async () => {
    const { organizer, org } = await makeOrganizer();
    const { organizer: other } = await makeOrganizer();
    const draft = await call(organizer, 'POST', '/organizer/events', { organizationId: org.id, title: 'Only a title' });
    assert.equal(draft.status, 201);
    const incomplete = await call(organizer, 'POST', `/organizer/events/${draft.body.id}/publish`, { revision: draft.body.revision });
    assert.equal(incomplete.status, 400);
    assert.ok(incomplete.body.fieldErrors.description);
    for (const optional of ['imageId', 'imageAlt', 'contactEmail', 'registrationDeadline', 'meetingUrl']) {
      assert.equal(incomplete.body.fieldErrors[optional], undefined, `${optional} is optional`);
    }

    const online = await call(organizer, 'PATCH', `/organizer/events/${draft.body.id}`, {
      revision: draft.body.revision, mode: 'ONLINE', startAt: at(DAY), endAt: at(DAY - HOUR),
    });
    assert.equal(online.status, 200);
    const pub2 = await call(organizer, 'POST', `/organizer/events/${draft.body.id}/publish`, { revision: online.body.revision });
    assert.equal(pub2.status, 400);
    assert.equal(pub2.body.fieldErrors.meetingUrl, undefined, 'online event may be published before the link is known');
    assert.ok(pub2.body.fieldErrors.endAt, 'end before start rejected');

    const stale = await call(organizer, 'PATCH', `/organizer/events/${draft.body.id}`, { revision: draft.body.revision, title: 'x' });
    assert.equal(stale.status, 409, 'stale revision rejected');

    const event = await publishEvent(organizer, org, { title: 'Scoped event' });
    const feed = await call(organizer, 'GET', '/events?q=scoped');
    assert.equal(feed.body.items.length, 1);
    const draftsHidden = await call(organizer, 'GET', '/events?q=only a title');
    assert.equal(draftsHidden.body.items.length, 0, 'drafts are not discoverable');

    // AT-04: other organizer guessing the id
    assert.equal((await call(other, 'GET', `/organizer/events/${event.id}`)).status, 404);
    assert.equal((await call(other, 'GET', `/organizer/events/${event.id}/participants`)).status, 404);
    assert.equal((await call(other, 'PATCH', `/organizer/events/${event.id}`, { revision: event.revision, title: 'hack' })).status, 404);

    // AT-19: suspend the assignment
    const assignment = await mods.db.one('SELECT id FROM organizer_assignments WHERE user_id = ?', [organizer.id]);
    const sus = await call(admin, 'POST', `/admin/assignments/${assignment.id}/suspend`, { reason: 'Investigation' });
    assert.equal(sus.status, 200);
    assert.equal((await call(organizer, 'GET', `/organizer/events/${event.id}/participants`)).status, 403);
    assert.equal((await call(organizer, 'GET', '/events')).status, 200, 'student access persists');
    const restore = await call(admin, 'POST', `/admin/assignments/${assignment.id}/restore`, { reason: 'Cleared' });
    assert.equal(restore.status, 200);
    assert.equal((await call(organizer, 'GET', `/organizer/events/${event.id}/participants`)).status, 200);
  });

  test('AT-06/07: 50 concurrent submissions for the last seat; repeat submission is idempotent', async () => {
    const { organizer, org } = await makeOrganizer();
    const event = await publishEvent(organizer, org, { capacity: 1, title: 'Race for a seat' });
    const users = [];
    for (let i = 0; i < 50; i += 1) users.push(await makeUser({ name: `Racer ${i}` }));
    const results = await Promise.all(users.map((u) => call(u, 'POST', `/events/${event.id}/registrations`, {})));
    const statuses = results.map((r) => r.body.enrollment?.status);
    assert.ok(results.every((r) => r.status === 201), JSON.stringify(results.find((r) => r.status !== 201)?.body));
    assert.equal(statuses.filter((s) => s === 'REGISTERED').length, 1);
    assert.equal(statuses.filter((s) => s === 'WAITLISTED').length, 49);

    const again = await call(users[3], 'POST', `/events/${event.id}/registrations`, {});
    assert.equal(again.status, 200);
    assert.equal(again.body.created, false);
    const rows = await mods.db.one('SELECT COUNT(*) AS n FROM enrollments WHERE event_id = ? AND user_id = ?', [event.id, users[3].id]);
    assert.equal(Number(rows.n), 1);
    const jobs = await mods.db.one(`SELECT COUNT(*) AS n FROM email_jobs WHERE recipient_email = ? AND event_id = ?`, [users[3].email, event.id]);
    assert.equal(Number(jobs.n), 1, 'no duplicate email job');
  });

  test('AT-08/09/10: midnight cutoff, promotion after deadline, none after start or cancellation', async () => {
    setNow('2027-04-01T03:00:00.000Z');
    const { organizer, org } = await makeOrganizer();
    // event starts 2027-04-05 10:00 KST (01:00Z); cutoff 2027-04-05 00:00 KST = 2027-04-04T15:00Z
    const event = await publishEvent(organizer, org, {
      capacity: 1,
      startAt: '2027-04-05T01:00:00.000Z',
      endAt: '2027-04-05T03:00:00.000Z',
      registrationDeadline: '2027-04-03T00:00:00.000Z',
    });
    const [s1, s2, s3] = [await makeUser({ name: 'S1' }), await makeUser({ name: 'S2' }), await makeUser({ name: 'S3' })];
    const r1 = await call(s1, 'POST', `/events/${event.id}/registrations`, { visibility: 'PUBLIC' });
    advance(5); // distinct enqueue timestamps (the controlled clock is otherwise frozen)
    const r2 = await call(s2, 'POST', `/events/${event.id}/registrations`, {});
    advance(5);
    const r3 = await call(s3, 'POST', `/events/${event.id}/registrations`, {});
    assert.equal(r1.body.enrollment.status, 'REGISTERED');
    assert.equal(r2.body.enrollment.waitlistPosition, 1);
    assert.equal(r3.body.enrollment.waitlistPosition, 2);

    // AT-09: after the signup deadline but before the cutoff, cancellation promotes the earliest
    setNow('2027-04-04T14:59:59.000Z'); // 23:59:59 KST the previous day
    const late = await call(await makeUser({ name: 'Late' }), 'POST', `/events/${event.id}/registrations`, {});
    assert.equal(late.status, 409, 'new registration closed after deadline');
    const c1 = await call(s1, 'POST', `/enrollments/${r1.body.enrollment.id}/cancel`);
    assert.equal(c1.status, 200, JSON.stringify(c1.body));
    assert.equal(c1.body.promoted, 1);
    const s2row = await mods.db.one('SELECT status FROM enrollments WHERE id = ?', [r2.body.enrollment.id]);
    assert.equal(s2row.status, 'REGISTERED');
    assert.equal((await emailsFor(s2.email, 'PROMOTION')).length, 1);

    // AT-08: exactly at 00:00:00 KST on the event date, cancellation is rejected
    setNow('2027-04-04T15:00:00.000Z');
    const c2 = await call(s2, 'POST', `/enrollments/${r2.body.enrollment.id}/cancel`);
    assert.equal(c2.status, 409);
    assert.equal(c2.body.code, 'CUTOFF_PASSED');
    const c3 = await call(s3, 'POST', `/enrollments/${r3.body.enrollment.id}/cancel`);
    assert.equal(c3.status, 409, 'waitlisted cancellation also rejected at cutoff');

    // AT-10: capacity increase at/after start does not promote
    setNow('2027-04-05T01:00:00.000Z');
    const fresh = await call(organizer, 'GET', `/organizer/events/${event.id}`);
    const edit = await call(organizer, 'PATCH', `/organizer/events/${event.id}`, { revision: fresh.body.revision, capacity: 5 });
    assert.equal(edit.status, 409, 'edits rejected after start');
    const s3row = await mods.db.one('SELECT status FROM enrollments WHERE id = ?', [r3.body.enrollment.id]);
    assert.equal(s3row.status, 'WAITLISTED');

    // completion keeps "Not promoted from waitlist" history
    setNow('2027-04-05T04:00:00.000Z');
    await mods.lifecycle.runLifecycle();
    const past = await call(s3, 'GET', '/my-events?tab=past');
    assert.equal(past.body.items.length, 1);
    assert.equal(past.body.items[0].status, 'WAITLISTED');
    const feed = await call(s3, 'GET', '/events');
    assert.ok(!feed.body.items.some((e) => e.id === event.id), 'completed events leave discovery');
  });

  test('AT-10b: event cancellation stops promotion and notifies everyone', async () => {
    setNow('2027-05-01T03:00:00.000Z');
    const { organizer, org } = await makeOrganizer();
    const event = await publishEvent(organizer, org, { capacity: 1 });
    const a = await makeUser({ name: 'A' });
    const b = await makeUser({ name: 'B' });
    await call(a, 'POST', `/events/${event.id}/registrations`, {});
    await call(b, 'POST', `/events/${event.id}/registrations`, {});
    const cancel = await call(organizer, 'POST', `/organizer/events/${event.id}/cancel`, { reason: 'Weather', confirm: true });
    assert.equal(cancel.status, 200, JSON.stringify(cancel.body));
    const rows = await mods.db.q('SELECT status FROM enrollments WHERE event_id = ?', [event.id]);
    assert.ok(rows.every((r) => r.status === 'EVENT_CANCELLED'));
    assert.equal((await emailsFor(b.email, 'EVENT_CANCELLATION')).length, 1);
    const pending = await mods.db.one(`SELECT COUNT(*) AS n FROM email_jobs WHERE event_id = ? AND kind = 'REMINDER' AND status = 'PENDING'`, [event.id]);
    assert.equal(Number(pending.n), 0, 'reminders suppressed');
    const history = await call(a, 'GET', '/my-events?tab=cancelled');
    assert.equal(history.body.items[0].cancellation.eventReason, 'Weather');
  });

  test('AT-11: suspended first queued user is skipped and keeps order when restored', async () => {
    setNow('2027-06-01T03:00:00.000Z');
    const { organizer, org } = await makeOrganizer();
    const event = await publishEvent(organizer, org, { capacity: 1 });
    const [holder, first, second] = [await makeUser({ name: 'Holder' }), await makeUser({ name: 'First' }), await makeUser({ name: 'Second' })];
    const h = await call(holder, 'POST', `/events/${event.id}/registrations`, {});
    const f = await call(first, 'POST', `/events/${event.id}/registrations`, {});
    advance(1000);
    const s = await call(second, 'POST', `/events/${event.id}/registrations`, {});
    const sus = await call(admin, 'POST', `/admin/users/${first.id}/suspend`, { reason: 'test', confirm: true });
    assert.equal(sus.status, 200, JSON.stringify(sus.body));
    await call(holder, 'POST', `/enrollments/${h.body.enrollment.id}/cancel`);
    assert.equal((await mods.db.one('SELECT status FROM enrollments WHERE id = ?', [s.body.enrollment.id])).status, 'REGISTERED');
    assert.equal((await mods.db.one('SELECT status FROM enrollments WHERE id = ?', [f.body.enrollment.id])).status, 'WAITLISTED');
    const restore = await call(admin, 'POST', `/admin/users/${first.id}/restore`, { reason: 'ok', confirm: true });
    assert.equal(restore.status, 200);
    const pos = await call(first, 'GET', `/my-events/${f.body.enrollment.id}`);
    assert.equal(pos.body.waitlistPosition, 1);
    assert.equal((await call(admin, 'POST', `/admin/users/${admin.id}/suspend`, { reason: 'x', confirm: true })).status, 403, 'no self suspension');
  });

  test('AT-12: capacity increase allocates waitlist first; Unlimited drains it', async () => {
    setNow('2027-07-01T03:00:00.000Z');
    const { organizer, org } = await makeOrganizer();
    const event = await publishEvent(organizer, org, { capacity: 1 });
    const users = [];
    for (let i = 0; i < 4; i += 1) {
      users.push(await makeUser({ name: `Cap ${i}` }));
      await call(users[i], 'POST', `/events/${event.id}/registrations`, {});
      advance(10);
    }
    let view = await call(organizer, 'GET', `/organizer/events/${event.id}`);
    const tooLow = await call(organizer, 'PATCH', `/organizer/events/${event.id}`, { revision: view.body.revision, capacity: 0 });
    assert.equal(tooLow.status, 400);
    const up = await call(organizer, 'PATCH', `/organizer/events/${event.id}`, { revision: view.body.revision, capacity: 2 });
    assert.equal(up.status, 200, JSON.stringify(up.body));
    assert.equal(up.body.registeredCount, 2);
    const unlimited = await call(organizer, 'PATCH', `/organizer/events/${event.id}`, { revision: up.body.revision, unlimited: true });
    assert.equal(unlimited.body.registeredCount, 4);
    assert.equal(unlimited.body.waitlistedCount, 0);
  });

  test('Optional event fields: defaults, meeting URL only for Registered, waitlisted overlaps', async () => {
    setNow('2027-09-01T03:00:00.000Z');
    const { organizer, org } = await makeOrganizer();
    // no image, image description, meeting URL, contact email or registration deadline
    const draft = await call(organizer, 'POST', '/organizer/events', {
      organizationId: org.id, title: 'Minimal online talk', description: 'Talk', category: 'SEMINAR', language: 'ENGLISH',
      mode: 'ONLINE', capacity: 1, unlimited: false, startAt: at(3 * DAY), endAt: at(3 * DAY + HOUR),
    });
    assert.equal(draft.status, 201, JSON.stringify(draft.body));
    const published = await call(organizer, 'POST', `/organizer/events/${draft.body.id}/publish`, { revision: draft.body.revision });
    assert.equal(published.status, 200, JSON.stringify(published.body));
    assert.equal(published.body.registrationDeadline, published.body.startAt, 'deadline defaults to the start');
    assert.equal(published.body.imageUrl, null);

    const seated = await makeUser({ name: 'Seated' });
    const waiting = await makeUser({ name: 'Waiting' });
    const outsider = await makeUser({ name: 'Outsider' });
    assert.equal((await call(seated, 'POST', `/events/${draft.body.id}/registrations`, {})).status, 201);
    assert.equal((await call(waiting, 'POST', `/events/${draft.body.id}/registrations`, {})).status, 201);

    const view = (await call(outsider, 'GET', `/events/${draft.body.id}`)).body;
    assert.equal(view.contactEmail, 'club@kaist.ac.kr', 'organization contact email is the fallback');
    assert.equal(view.meetingUrlStatus, 'NOT_SET');
    assert.equal(view.imageAlt, null);

    const withUrl = await call(organizer, 'PATCH', `/organizer/events/${draft.body.id}`, {
      revision: published.body.revision, meetingUrl: 'https://zoom.us/j/123',
    });
    assert.equal(withUrl.status, 200, JSON.stringify(withUrl.body));
    const forSeated = (await call(seated, 'GET', `/events/${draft.body.id}`)).body;
    assert.equal(forSeated.meetingUrl, 'https://zoom.us/j/123');
    assert.equal(forSeated.meetingUrlStatus, 'AVAILABLE');
    for (const viewer of [waiting, outsider]) {
      const other = (await call(viewer, 'GET', `/events/${draft.body.id}`)).body;
      assert.equal(other.meetingUrl, null, 'waitlisted and other students do not get the link');
      assert.equal(other.meetingUrlStatus, 'REGISTERED_ONLY');
      assert.equal(other.location, 'Online');
    }
    const feed = await call(outsider, 'GET', '/events?q=minimal online talk');
    assert.ok(!JSON.stringify(feed.body).includes('zoom.us'), 'Discover cards never include the link');
    const [seatedMail] = await emailsFor(seated.email, 'EVENT_CHANGE');
    const [waitingMail] = await emailsFor(waiting.email, 'EVENT_CHANGE');
    assert.ok(seatedMail.text_body.includes('https://zoom.us/j/123'));
    assert.ok(!waitingMail.text_body.includes('zoom.us'), 'change email hides the link from the waitlist');

    // overlap with a waitlist entry is warned about too (client decision #6)
    const overlapping = await publishEvent(organizer, org, { capacity: 5, startAt: at(3 * DAY + 30 * 60_000), endAt: at(3 * DAY + 2 * HOUR) });
    const warn = await call(waiting, 'POST', `/events/${overlapping.id}/registrations`, {});
    assert.equal(warn.status, 409);
    assert.equal(warn.body.code, 'CONFLICT_ACK_REQUIRED');
    assert.equal(warn.body.conflicts[0].status, 'WAITLISTED');

    // a bad optional value is still rejected
    const bad = await call(organizer, 'PATCH', `/organizer/events/${draft.body.id}`, { revision: withUrl.body.revision, contactEmail: 'nope' });
    assert.equal(bad.status, 400);
    assert.ok(bad.body.fieldErrors.contactEmail);
  });

  test('Blank deadline follows the start; reminders carry the meeting link as it is when sent', async () => {
    setNow('2027-10-01T03:00:00.000Z');
    const { organizer, org } = await makeOrganizer();
    const base = {
      organizationId: org.id, title: 'Follow me', description: 'd', category: 'SEMINAR', language: 'ENGLISH',
      mode: 'ONLINE', capacity: 10, unlimited: false, startAt: at(3 * DAY), endAt: at(3 * DAY + HOUR),
    };
    const draft = await call(organizer, 'POST', '/organizer/events', base);
    const published = (await call(organizer, 'POST', `/organizer/events/${draft.body.id}/publish`, { revision: draft.body.revision })).body;
    assert.equal(published.registrationDeadline, published.startAt);

    // the editor sends every field, so the unchanged deadline comes back with the new start
    const moved = await call(organizer, 'PATCH', `/organizer/events/${published.id}`, {
      revision: published.revision, startAt: at(4 * DAY), endAt: at(4 * DAY + HOUR), registrationDeadline: published.registrationDeadline,
    });
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    assert.equal(moved.body.registrationDeadline, at(4 * DAY), 'deadline moved with the start');
    const earlier = await call(organizer, 'PATCH', `/organizer/events/${published.id}`, { revision: moved.body.revision, startAt: at(2 * DAY) });
    assert.equal(earlier.status, 200, JSON.stringify(earlier.body));
    assert.equal(earlier.body.registrationDeadline, at(2 * DAY), 'moving the start earlier works too');

    // a deadline set apart from the start stays where it is
    const fixed = await publishEvent(organizer, org, { title: 'Fixed deadline', registrationDeadline: at(DAY) });
    const shifted = await call(organizer, 'PATCH', `/organizer/events/${fixed.id}`, { revision: fixed.revision, startAt: at(5 * DAY), endAt: at(5 * DAY + HOUR) });
    assert.equal(shifted.body.registrationDeadline, at(DAY));

    // reminder queued before the link exists, sent after it was added
    const student = await makeUser({ name: 'Reminded' });
    assert.equal((await call(student, 'POST', `/events/${published.id}/registrations`, {})).status, 201);
    const withUrl = await call(organizer, 'PATCH', `/organizer/events/${published.id}`, { revision: earlier.body.revision, meetingUrl: 'https://meet.example.org/late' });
    assert.equal(withUrl.status, 200);
    advance(DAY + 60_000); // past the 24h reminder (start is 2 days out)
    await mods.email.processDueEmails(500);
    const reminder = mods.sink.outbox.filter((m) => m.to === student.email && /Reminder/.test(m.subject)).at(-1);
    assert.ok(reminder, 'reminder sent');
    assert.match(reminder.text, /Meeting link: https:\/\/meet\.example\.org\/late/);
    assert.ok(!reminder.text.includes('[[meeting-link]]'));
  });

  test('Malformed input gets 4xx, never 500: null characters, bad dates, long values, bad paths', async () => {
    const { organizer, org } = await makeOrganizer();
    const u = await makeUser({ name: 'Odd Input' });
    // U+0000 cannot be stored by PostgreSQL
    for (const [who, method, path, body] of [
      [u, 'PATCH', '/auth/me', { name: 'A\u0000B' }],
      [organizer, 'POST', '/organizer/events', { organizationId: org.id, title: 'T', description: 'x\u0000' }],
      [u, 'PUT', '/kaist-feed/preferences', { includeKeywords: ['\u0000'], excludeKeywords: [] }],
      [u, 'GET', '/events?q=%00', undefined],
    ]) {
      const r = await call(who, method, path, body);
      assert.equal(r.status, 400, `${method} ${path}`);
      assert.equal(r.body.code, 'INVALID_CHARACTERS');
    }
    // dates JavaScript would accept but are not real or storable
    for (const bad of ['2026-02-30T10:00:00Z', '2027', '12345', '9999-12-31T00:00:00Z', '0001-01-01T00:00:00Z', '2027-03-10T24:00:00Z']) {
      const r = await call(organizer, 'POST', '/organizer/events', { organizationId: org.id, title: 'Bad date', startAt: bad });
      assert.equal(r.status, 400, bad);
      assert.ok(r.body.fieldErrors.startAt, bad);
    }
    const kst = await call(organizer, 'POST', '/organizer/events', { organizationId: org.id, title: 'KST offset', startAt: '2027-05-01T10:00+09:00' });
    assert.equal(kst.status, 201);
    assert.equal(kst.body.startAt, '2027-05-01T01:00:00.000Z');
    // values longer than their columns
    const longReason = await call(admin, 'POST', `/admin/organizations/${org.id}/deactivate`, { reason: 'x'.repeat(1001) });
    assert.equal(longReason.status, 400);
    const longEmail = await call(null, 'POST', '/auth/login', { email: `${'x'.repeat(300)}@kaist.ac.kr`, password: 'whatever pw 12' });
    assert.equal(longEmail.status, 401);
    // malformed path parameters
    assert.equal((await call(admin, 'POST', '/admin/email-jobs/not-an-id/retry', {})).status, 404);
    assert.equal((await call(u, 'GET', '/events/%E0%A4%A')).status, 400);
  });

  test('AT-13: overlap warning requires acknowledgement; touching intervals do not overlap', async () => {
    setNow('2027-08-01T03:00:00.000Z');
    const { organizer, org } = await makeOrganizer();
    const base1 = await publishEvent(organizer, org, { capacity: 10, startAt: at(3 * DAY), endAt: at(3 * DAY + 2 * HOUR) });
    const overlap = await publishEvent(organizer, org, { capacity: 10, startAt: at(3 * DAY + HOUR), endAt: at(3 * DAY + 3 * HOUR) });
    const touching = await publishEvent(organizer, org, { capacity: 10, startAt: at(3 * DAY + 2 * HOUR), endAt: at(3 * DAY + 4 * HOUR) });
    const u = await makeUser({ name: 'Busy' });
    await call(u, 'POST', `/events/${base1.id}/registrations`, {});
    const warn = await call(u, 'POST', `/events/${overlap.id}/registrations`, {});
    assert.equal(warn.status, 409);
    assert.equal(warn.body.code, 'CONFLICT_ACK_REQUIRED');
    assert.equal(warn.body.conflicts[0].eventId, base1.id);
    const ack = await call(u, 'POST', `/events/${overlap.id}/registrations`, { acknowledgeConflicts: true });
    assert.equal(ack.status, 201);
    const v = await makeUser({ name: 'Edge' });
    await call(v, 'POST', `/events/${base1.id}/registrations`, {});
    const edge = await call(v, 'POST', `/events/${touching.id}/registrations`, {});
    assert.equal(edge.status, 201, 'touching endpoints do not warn');
  });

  test('AT-14: friend, nonfriend and blocked viewers of Private/Public enrollments', async () => {
    setNow('2027-09-01T03:00:00.000Z');
    const { organizer, org } = await makeOrganizer();
    const event = await publishEvent(organizer, org, { capacity: 10 });
    const owner = await makeUser({ name: 'Owner' });
    const friend = await makeUser({ name: 'Friend' });
    const stranger = await makeUser({ name: 'Stranger' });
    const req = await call(owner, 'POST', '/friend-requests', { userId: friend.id });
    assert.equal(req.body.status, 'SENT');
    const reciprocal = await call(friend, 'POST', '/friend-requests', { userId: owner.id });
    assert.equal(reciprocal.body.status, 'RECIPROCAL_PENDING');
    assert.equal((await call(owner, 'POST', `/friend-requests/${req.body.request.id}/accept`)).status, 404, 'only recipient accepts');
    assert.equal((await call(friend, 'POST', `/friend-requests/${req.body.request.id}/accept`)).status, 200);

    const reg = await call(owner, 'POST', `/events/${event.id}/registrations`, { visibility: 'PRIVATE' });
    let seen = await call(friend, 'GET', `/events/${event.id}`);
    assert.equal(seen.body.friendsAttending.length, 0, 'private never appears');
    assert.equal(seen.body.registeredCount, 1, 'totals include private seats');
    await call(owner, 'PATCH', `/my-events/${reg.body.enrollment.id}/visibility`, { visibility: 'PUBLIC' });
    seen = await call(friend, 'GET', `/events/${event.id}`);
    assert.equal(seen.body.friendsAttending[0].id, owner.id);
    assert.equal((await call(stranger, 'GET', `/events/${event.id}`)).body.friendsAttending.length, 0);
    assert.equal((await call(friend, 'GET', `/users/${owner.id}`)).body.publicUpcomingRegistrations.length, 1);
    assert.equal((await call(stranger, 'GET', `/users/${owner.id}`)).body.publicUpcomingRegistrations.length, 0);
    assert.equal((await call(friend, 'GET', '/friends/activity')).body.items.length, 1);

    // block removes friendship and all mutual visibility; unblock does not restore it
    assert.equal((await call(owner, 'POST', '/blocks', { userId: friend.id })).status, 200);
    assert.equal((await call(friend, 'GET', `/users/${owner.id}`)).status, 404);
    assert.equal((await call(owner, 'GET', `/users/${friend.id}`)).status, 404);
    assert.equal((await call(friend, 'GET', `/events/${event.id}`)).body.friendsAttending.length, 0);
    const search = await call(friend, 'GET', `/users/search?q=owner`);
    assert.ok(!search.body.items.some((x) => x.id === owner.id), 'blocked pair hidden from search');
    assert.equal((await call(friend, 'POST', '/friend-requests', { userId: owner.id })).status, 404);
    await call(owner, 'DELETE', `/blocks/${friend.id}`);
    assert.equal((await call(friend, 'GET', `/users/${owner.id}`)).body.relationship, 'NONE');
  });

  test('AT-15: form validation and schema lock after first waitlist entry', async () => {
    setNow('2027-10-01T03:00:00.000Z');
    const { organizer, org } = await makeOrganizer();
    const event = await publishEvent(organizer, org, { capacity: 1 }, [
      { label: 'T-shirt size', type: 'SINGLE_CHOICE', required: true, options: ['S', 'M', 'L'] },
      { label: 'Comment', type: 'SHORT_TEXT', required: false },
    ]);
    const [q1, q2] = event.questions;
    const u = await makeUser({ name: 'Former' });
    const missing = await call(u, 'POST', `/events/${event.id}/registrations`, { answers: { [q2.id]: 'hi' } });
    assert.equal(missing.status, 400);
    assert.ok(missing.body.fieldErrors[`answers.${q1.id}`]);
    const invalid = await call(u, 'POST', `/events/${event.id}/registrations`, { answers: { [q1.id]: 'XL' } });
    assert.equal(invalid.status, 400);
    assert.equal(Number((await mods.db.one('SELECT COUNT(*) AS n FROM enrollments WHERE event_id = ?', [event.id])).n), 0);
    const ok = await call(u, 'POST', `/events/${event.id}/registrations`, { answers: { [q1.id]: 'M' } });
    assert.equal(ok.status, 201);
    const lock = await call(organizer, 'PUT', `/organizer/events/${event.id}/questions`, { questions: [] });
    assert.equal(lock.status, 409);
    const parts = await call(organizer, 'GET', `/organizer/events/${event.id}/participants?status=REGISTERED`);
    assert.equal(parts.body.items[0].answers[0].value, 'M');
    assert.equal((await call(await makeUser({ name: 'Nosy' }), 'GET', `/organizer/events/${event.id}/participants`)).status, 404);
  });

  test('AT-16: time change emails participants and recalculates reminders', async () => {
    setNow('2027-11-01T03:00:00.000Z');
    const { organizer, org } = await makeOrganizer();
    const event = await publishEvent(organizer, org, { capacity: 5 });
    const u = await makeUser({ name: 'Reminded' });
    const reg = await call(u, 'POST', `/events/${event.id}/registrations`, {});
    const before = await mods.db.q(`SELECT * FROM email_jobs WHERE enrollment_id = ? AND kind = 'REMINDER'`, [reg.body.enrollment.id]);
    assert.equal(before.length, 2);
    const view = await call(organizer, 'GET', `/organizer/events/${event.id}`);
    const edit = await call(organizer, 'PATCH', `/organizer/events/${event.id}`, {
      revision: view.body.revision, startAt: at(4 * DAY), endAt: at(4 * DAY + HOUR), venue: 'New hall',
    });
    assert.equal(edit.status, 200, JSON.stringify(edit.body));
    const change = await emailsFor(u.email, 'EVENT_CHANGE');
    assert.equal(change.length, 1);
    assert.match(change[0].text_body, /Venue: E3-1 1501 → New hall/);
    const reminders = await mods.db.q(`SELECT status, schedule_revision FROM email_jobs WHERE enrollment_id = ? AND kind = 'REMINDER'`, [reg.body.enrollment.id]);
    assert.equal(reminders.filter((r) => r.status === 'SUPPRESSED').length, 2);
    assert.equal(reminders.filter((r) => r.status === 'PENDING' && Number(r.schedule_revision) === 2).length, 2);
  });

  test('AT-17: provider failure is retried on the same job; enrollment survives', async () => {
    setNow('2027-12-01T03:00:00.000Z');
    await mods.email.processDueEmails(1000); // drain
    const { organizer, org } = await makeOrganizer();
    const event = await publishEvent(organizer, org, { capacity: 5 });
    const u = await makeUser({ name: 'Mailfail' });
    await call(u, 'POST', `/events/${event.id}/registrations`, {});
    mods.sink.failNext = 100;
    await mods.email.processDueEmails(1000);
    let job = (await emailsFor(u.email, 'REGISTRATION'))[0];
    assert.equal(job.status, 'PENDING');
    assert.equal(Number(job.attempts), 1);
    for (const minutes of [1, 4, 10]) { advance(minutes * 60_000 + 1000); await mods.email.processDueEmails(1000); }
    job = (await emailsFor(u.email, 'REGISTRATION'))[0];
    assert.equal(job.status, 'FAILED');
    mods.sink.failNext = 0;
    const retry = await call(admin, 'POST', `/admin/email-jobs/${job.id}/retry`);
    assert.equal(retry.status, 200);
    await mods.email.processDueEmails(1000);
    const final = await emailsFor(u.email, 'REGISTRATION');
    assert.equal(final.length, 1);
    assert.equal(final[0].status, 'SENT');
    assert.equal(Number((await mods.db.one('SELECT COUNT(*) AS n FROM enrollments WHERE user_id = ?', [u.id])).n), 1);
  });

  test('HIST-08: visibility change rechecks time after an event lock', async () => {
    setNow('2028-01-01T03:00:00.000Z');
    const { organizer, org } = await makeOrganizer();
    const event = await publishEvent(organizer, org, { capacity: 5 });
    const u = await makeUser({ name: 'Visibility Race' });
    const reg = await call(u, 'POST', `/events/${event.id}/registrations`, { visibility: 'PRIVATE' });
    assert.equal(reg.status, 201);
    const id = reg.body.enrollment.id;
    const { changeVisibilityInDb } = await import('../src/services/myEventsDbAdapter.js');
    const client = await mods.pool.getPool().connect();
    let pending;
    try {
      await client.query('BEGIN');
      await client.query('SELECT id FROM events WHERE id = $1 FOR UPDATE', [event.id]);
      // Attach a rejection handler immediately so a fast failure cannot be unhandled.
      pending = changeVisibilityInDb(u, id, 'PUBLIC').then(
        (value) => ({ value }), (error) => ({ error }),
      );
      let blocked = false;
      for (let i = 0; i < 200; i += 1) {
        const row = await mods.db.one(`SELECT COUNT(*) AS n FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock'
            AND query LIKE 'SELECT * FROM events WHERE id = % FOR UPDATE'`);
        if (Number(row.n) > 0) { blocked = true; break; }
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      assert.ok(blocked, 'visibility update must wait for the event row lock');
      setNow(event.endAt); // exact end boundary, even if lifecycle worker has not run
    } finally {
      await client.query('ROLLBACK');
      client.release();
      if (pending) await pending;
    }
    const outcome = await pending;
    assert.equal(outcome.error?.code, 'NOT_EDITABLE');
    assert.equal((await mods.db.one('SELECT visibility FROM enrollments WHERE id = ?', [id])).visibility, 'PRIVATE');
    const denied = await call(u, 'PATCH', `/my-events/${id}/visibility`, { visibility: 'PUBLIC' });
    assert.equal(denied.status, 409);
  });

  test('HIST-01..10: paginated list preserves detail, order, waitlist rank and totals', async () => {
    setNow('2028-01-01T03:00:00.000Z');
    const { organizer, org } = await makeOrganizer();
    const owner = await makeUser({ name: 'Paged History' });
    const other = await makeUser({ name: 'Earlier Waiter' });
    const upcoming = [];
    // 55 events, two start-time ties per group; IDs define the stable tie order.
    for (let i = 0; i < 55; i += 1) {
      const eventId = randomUUID();
      const id = randomUUID();
      const start = new Date(current.getTime() + (2 + Math.floor(i / 2)) * DAY);
      const end = new Date(start.getTime() + HOUR);
      await mods.db.q(`INSERT INTO events (id, organization_id, creator_id, title, mode, venue, state,
        start_at, end_at, registration_deadline, capacity, created_at, updated_at)
        VALUES (?, ?, ?, ?, 'IN_PERSON', 'E3', 'PUBLISHED', ?, ?, ?, 10, ?, ?)`,
      [eventId, org.id, organizer.id, `Paged event ${i}`, start, end, start, current, current]);
      const status = i === 0 ? 'WAITLISTED' : 'REGISTERED';
      if (i === 0) await mods.db.q(`INSERT INTO enrollments (id, user_id, event_id, status, visibility, enqueued_at, created_at)
        VALUES (?, ?, ?, 'WAITLISTED', 'PRIVATE', ?, ?)`, [randomUUID(), other.id, eventId, new Date(current.getTime() - 1000), current]);
      await mods.db.q(`INSERT INTO enrollments (id, user_id, event_id, status, visibility, enqueued_at, created_at)
        VALUES (?, ?, ?, ?, 'PRIVATE', ?, ?)`, [id, owner.id, eventId, status, current, current]);
      upcoming.push({ id, start, status });
    }
    upcoming.sort((a, b) => a.start - b.start || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const first = await call(owner, 'GET', '/my-events?tab=upcoming&page=1');
    const second = await call(owner, 'GET', '/my-events?tab=upcoming&page=2');
    const third = await call(owner, 'GET', '/my-events?tab=upcoming&page=3');
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.equal(second.status, 200);
    assert.equal(third.status, 200);
    assert.equal(first.body.total, 55);
    assert.equal(first.body.totalPages, 2);
    assert.equal(first.body.pageSize, 50);
    assert.equal(second.body.page, 2);
    assert.equal(third.body.total, 55);
    assert.deepEqual(third.body.items, []);
    const items = [...first.body.items, ...second.body.items];
    assert.deepEqual(items.map((item) => item.enrollmentId), upcoming.map((item) => item.id));
    assert.equal(items.find((item) => item.status === 'WAITLISTED').waitlistPosition, 2);
    for (const item of [items[0], items[54]]) {
      const detail = await call(owner, 'GET', `/my-events/${item.enrollmentId}`);
      assert.equal(detail.status, 200);
      const { answers, ...withoutAnswers } = detail.body;
      assert.deepEqual(item, withoutAnswers);
    }
    const cancelled = items.find((item) => item.status === 'REGISTERED');
    await mods.db.q(`UPDATE enrollments SET status = 'STUDENT_CANCELLED', cancelled_at = ? WHERE id = ?`, [current, cancelled.enrollmentId]);
    const history = await call(owner, 'GET', '/my-events?tab=cancelled');
    assert.equal(history.body.total, 1);
    assert.equal(history.body.items[0].enrollmentId, cancelled.enrollmentId);
    advance(40 * DAY);
    const past = await call(owner, 'GET', '/my-events?tab=past');
    assert.equal(past.body.total, 54);
    assert.ok(past.body.items.every((item) => item.waitlistPosition === null));
    assert.deepEqual(past.body.items.map((item) => item.enrollmentId), upcoming
      .filter((item) => item.id !== cancelled.enrollmentId)
      .sort((a, b) => b.start - a.start || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .slice(0, 50).map((item) => item.id));
  });

  test('AT-18: completed then Admin-deleted event keeps owner history as a tombstone', async () => {
    setNow('2028-01-01T03:00:00.000Z');
    const { organizer, org } = await makeOrganizer();
    const event = await publishEvent(organizer, org, { capacity: 5, title: 'To be deleted' });
    const u = await makeUser({ name: 'Historian' });
    const reg = await call(u, 'POST', `/events/${event.id}/registrations`, { visibility: 'PRIVATE' });
    advance(4 * DAY);
    await mods.lifecycle.runLifecycle();
    const del = await call(admin, 'POST', `/admin/events/${event.id}/delete`, { reason: 'Cleanup', confirm: true });
    assert.equal(del.status, 200, JSON.stringify(del.body));
    assert.equal((await mods.db.one('SELECT status FROM enrollments WHERE id = ?', [reg.body.enrollment.id])).status, 'REGISTERED', 'final outcome preserved');
    const past = await call(u, 'GET', '/my-events?tab=past');
    assert.equal(past.body.items[0].event.deleted, true);
    const tomb = await call(u, 'GET', `/events/${event.id}`);
    assert.equal(tomb.body.deleted, true);
    assert.equal(tomb.body.title, 'To be deleted');
    assert.equal((await call(await makeUser({ name: 'Outsider' }), 'GET', `/events/${event.id}`)).status, 404);
    const auditRows = await call(admin, 'GET', `/admin/audit?action=EVENT_DELETE&target=${event.id}`);
    assert.equal(auditRows.body.items.length, 1);
  });

  test('Account deletion anonymizes, releases seats to the waitlist and frees the email', async () => {
    setNow('2028-02-01T03:00:00.000Z');
    const { organizer, org } = await makeOrganizer();
    const event = await publishEvent(organizer, org, { capacity: 1 }, [{ label: 'Note', type: 'SHORT_TEXT', required: false }]);
    const leaving = await makeUser({ name: 'Leaving Student' });
    const waiting = await makeUser({ name: 'Waiting Student' });
    const friend = await makeUser({ name: 'Their Friend' });
    const fr = await call(leaving, 'POST', '/friend-requests', { userId: friend.id });
    await call(friend, 'POST', `/friend-requests/${fr.body.request.id}/accept`);
    const reg = await call(leaving, 'POST', `/events/${event.id}/registrations`, { answers: { [event.questions[0].id]: 'secret note' } });
    advance(5);
    const wait = await call(waiting, 'POST', `/events/${event.id}/registrations`, {});
    assert.equal(wait.body.enrollment.status, 'WAITLISTED');

    assert.equal((await call(leaving, 'DELETE', '/auth/me', { password: 'wrong password!!', confirm: true })).status, 400);
    const del = await call(leaving, 'DELETE', '/auth/me', { password: PASSWORD, confirm: true });
    assert.equal(del.status, 200, JSON.stringify(del.body));
    assert.equal(del.body.cancelledEnrollments, 1);

    const row = await mods.db.one('SELECT * FROM users WHERE id = ?', [leaving.id]);
    assert.equal(row.status, 'DELETED');
    assert.equal(row.name, 'Deleted user');
    assert.notEqual(row.email, leaving.email);
    assert.equal((await mods.db.one('SELECT status FROM enrollments WHERE id = ?', [reg.body.enrollment.id])).status, 'STUDENT_CANCELLED');
    assert.equal((await mods.db.one('SELECT status FROM enrollments WHERE id = ?', [wait.body.enrollment.id])).status, 'REGISTERED', 'seat promoted');
    assert.equal(Number((await mods.db.one('SELECT COUNT(*) AS n FROM enrollment_answers WHERE enrollment_id = ?', [reg.body.enrollment.id])).n), 0);
    assert.equal((await call(friend, 'GET', '/friends')).body.items.length, 0);
    assert.equal((await call(friend, 'GET', `/users/${leaving.id}`)).status, 404);
    assert.equal((await call(null, 'POST', '/auth/login', { email: leaving.email, password: PASSWORD })).status, 401);
    assert.equal((await emailsFor(leaving.email, 'ACCOUNT_DELETED')).length, 1);

    // the same email can sign up again
    advance(2 * 60_000);
    const again = await call(null, 'POST', '/auth/signup/request-code', { name: 'Back Again', email: leaving.email });
    assert.equal(again.status, 200);
    await mods.email.processDueEmails(1000);
    const mail = [...mods.sink.outbox].reverse().find((m) => m.to === leaving.email && /signup code/.test(m.subject));
    assert.ok(mail, 'a real code is sent to the freed email');

    // the last active Admin cannot delete itself
    const admins = Number((await mods.db.one(`SELECT COUNT(*) AS n FROM users WHERE is_admin = 1 AND status = 'ACTIVE'`)).n);
    if (admins === 1) assert.equal((await call(admin, 'DELETE', '/auth/me', { password: PASSWORD, confirm: true })).status, 403);
  });

  test('KAIST feed: blocklist, incremental known ids, keyword filters and admin controls', async () => {
    const { setCrawler } = await import('../src/services/kaistCrawler.js');
    const feed = await import('../src/services/kaistFeedService.js');
    const saved = Object.fromEntries(['KAIST_ID', 'KAIST_PASSWORD', 'OTP_EMAIL', 'OTP_EMAIL_PASSWORD'].map((k) => [k, process.env[k]]));
    Object.assign(process.env, { KAIST_ID: 'crawler', KAIST_PASSWORD: 'x', OTP_EMAIL: 'x@naver.com', OTP_EMAIL_PASSWORD: 'x' });
    const mail = (id, subject, people) => ({
      id, subject, from: { name: 'Office', email: 'office@kaist.ac.kr' }, to: [{ name: 'All students', email: 'all@kaist.ac.kr' }], cc: [],
      receivedAt: '2027-03-01T10:00:00+09:00', body_text: `${subject} body`, body_html: `<p>${subject}</p>`, attachments: [{ name: 'a.pdf', size: 10 }],
      ...people,
    });
    const requests = [];
    const { writeFileSync, existsSync } = await import('node:fs');
    const { join } = await import('node:path');
    setCrawler(async (request) => {
      requests.push(request);
      const dir = request.email?.attachmentDir;
      const file = (name, content) => { const p = join(dir, name); writeFileSync(p, content); return p; };
      if (requests.length === 2) {
        return { ok: true, errors: {}, results: { email: { scanned: 0, items: [], attachmentsFor: {
          m4: [{ index: 0, name: 'a.pdf', size: 3, mimeType: 'application/pdf', file: file('old', 'OLD') }],
        } } } };
      }
      return {
        ok: true,
        errors: {},
        results: {
          email: {
            scanned: 4,
            items: [
              mail('m1', 'Library seminar notice', { attachments: [
                { index: 0, name: '안내문.pdf', size: 7, mimeType: 'application/pdf', file: file('f1', 'PDFDATA') },
                { index: 1, name: 'huge.zip', size: 99999999, mimeType: 'application/zip', skipped: 'too_large' },
              ] }),
              { id: 'm5', blocked: true },
              mail('m2', 'Personal reply', { to: [{ name: 'Me', email: 'crawler@kaist.ac.kr' }] }),
              mail('m3', 'Lab meeting', { cc: [{ name: 'Members Plrg', email: 'lab@kaist.ac.kr' }] }),
              mail('m4', 'Career fair', {}),
            ],
          },
          portal: {
            scanned: 2,
            items: [
              { id: 'p1', title: 'Scholarship notice', boardName: 'Notices', url: 'https://portal.kaist.ac.kr/x#p1', postedAt: '2027-03-02T09:00:00+09:00' },
              { id: 'p2', title: 'Dorm maintenance', boardName: 'Notices', url: 'https://portal.kaist.ac.kr/x#p2', postedAt: '2027-03-02T08:00:00+09:00' },
            ],
          },
        },
      };
    });
    try {
      const student = await makeUser({ name: 'Feed Reader' });
      assert.equal((await call(student, 'POST', '/admin/kaist-sync/email')).status, 403, 'students cannot trigger');
      assert.equal((await call(admin, 'POST', '/admin/email-blocklist', { pattern: 'Members Plrg' })).status, 201);

      const start = await call(admin, 'POST', '/admin/kaist-sync/all');
      assert.equal(start.status, 202, JSON.stringify(start.body));
      assert.equal((await call(admin, 'POST', '/admin/kaist-sync/portal')).status, 409, 'one sync at a time');
      await feed.waitForSync();
      const status = await call(admin, 'GET', '/admin/kaist-sync');
      const emailRun = status.body.runs.find((r) => r.source === 'EMAIL');
      assert.equal(emailRun.status, 'SUCCESS');
      assert.equal(emailRun.added, 2);
      assert.equal(emailRun.blocked, 3, 'own address, Members Plrg and crawler-blocked mail are not stored');
      assert.deepEqual(requests[0].email.knownIds, []);
      assert.equal(requests[0].email.maxNew, 50, 'first run is capped');
      assert.ok(requests[0].email.blockPatterns.includes('crawler@kaist.ac.kr'), 'crawler filters before download');
      assert.ok(requests[0].email.blockPatterns.includes('members plrg'));
      assert.equal(existsSync(requests[0].email.attachmentDir), false, 'temp download folder is removed');

      const stored = await mods.db.q(`SELECT external_id FROM external_items WHERE source = 'EMAIL' ORDER BY external_id`);
      assert.deepEqual(stored.map((r) => r.external_id), ['m1', 'm4']);
      const skipped = await mods.db.q(`SELECT external_id FROM external_skipped WHERE source = 'EMAIL' ORDER BY external_id`);
      assert.deepEqual(skipped.map((r) => r.external_id), ['m2', 'm3', 'm5'], 'blocked mails keep only their id');

      // second run passes known ids (including blocked ones) so only new items are fetched,
      // and re-downloads attachments of mails stored before files were collected
      await mods.db.q(`UPDATE external_items SET attachments_fetched = 0 WHERE external_id = 'm4'`);
      await call(admin, 'POST', '/admin/kaist-sync/email');
      await feed.waitForSync();
      assert.deepEqual([...requests[1].email.knownIds].sort(), ['m1', 'm2', 'm3', 'm4', 'm5']);
      assert.deepEqual(requests[1].email.backfillIds, ['m4']);
      assert.equal(requests[1].email.maxNew, 200);

      let list = await call(student, 'GET', '/kaist-feed');
      assert.equal(list.body.total, 4);
      assert.equal((await call(student, 'GET', '/kaist-feed?source=PORTAL')).body.total, 2);
      assert.equal((await call(student, 'PUT', '/kaist-feed/preferences', { includeKeywords: ['seminar', 'Scholarship'] })).status, 200);
      list = await call(student, 'GET', '/kaist-feed');
      assert.deepEqual(list.body.items.map((i) => i.title).sort(), ['Library seminar notice', 'Scholarship notice']);
      assert.equal(list.body.filtersApplied, true);
      await call(student, 'PUT', '/kaist-feed/preferences', { excludeKeywords: ['library'] });
      list = await call(student, 'GET', '/kaist-feed');
      assert.deepEqual(list.body.items.map((i) => i.title), ['Scholarship notice']);
      assert.equal((await call(student, 'GET', '/kaist-feed?all=true')).body.total, 4, 'all=true ignores my filters');
      const other = await makeUser({ name: 'Other Reader' });
      assert.equal((await call(other, 'GET', '/kaist-feed')).body.total, 4, 'filters are per user');

      const emails = (await call(student, 'GET', '/kaist-feed?all=true&source=EMAIL')).body.items;
      const emailItem = emails.find((i) => i.title === 'Library seminar notice');
      const detail = await call(student, 'GET', `/kaist-feed/${emailItem.id}`);
      assert.match(detail.body.bodyHtml, /<p>/);
      const [pdf, huge] = detail.body.attachments;
      assert.equal(pdf.downloadable, true);
      assert.equal(huge.downloadable, false);
      assert.equal(huge.reason, 'too_large');
      const res = await fetch(`${base}/api/kaist-feed/${emailItem.id}/attachments/${pdf.id}`, { headers: { Cookie: await sessionCookie(student.id) } });
      assert.equal(res.status, 200);
      assert.equal(await res.text(), 'PDFDATA');
      assert.equal(res.headers.get('content-type'), 'application/octet-stream');
      assert.match(res.headers.get('content-disposition'), /^attachment;.*filename\*=UTF-8''%EC%95%88%EB%82%B4%EB%AC%B8\.pdf/);
      const career = emails.find((i) => i.title === 'Career fair');
      const backfilled = await call(student, 'GET', `/kaist-feed/${career.id}`);
      assert.equal(backfilled.body.attachments[0].downloadable, true, 'old mail attachment backfilled');
      assert.equal(detail.body.recipientCount, 1);
      assert.equal(detail.body.to, undefined, 'recipient addresses are never returned');

      assert.equal((await call(admin, 'DELETE', `/admin/kaist-feed/${emailItem.id}`)).status, 200);
      assert.equal((await call(student, 'GET', `/kaist-feed/${emailItem.id}`)).status, 404);
    } finally {
      setCrawler(null);
      for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    }
  });

  test('Event attachments: organizer upload rules, student download, access control', async () => {
    setNow('2028-03-01T03:00:00.000Z');
    const { organizer, org } = await makeOrganizer();
    const { organizer: other } = await makeOrganizer();
    const event = await publishEvent(organizer, org, { capacity: 5 });
    const upload = async (user, name, content, type = 'application/pdf') => {
      const form = new FormData();
      form.append('file', new Blob([content], { type }), name);
      const r = await fetch(`${base}/api/organizer/events/${event.id}/attachments`, {
        method: 'POST', headers: { 'X-Requested-With': 'KAISTEvents', Cookie: await sessionCookie(user.id) }, body: form,
      });
      return { status: r.status, body: await r.json() };
    };
    const ok = await upload(organizer, '행사 안내.pdf', 'HELLO');
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    assert.equal(ok.body[0].name, '행사 안내.pdf', 'UTF-8 file names are kept');
    const bad = await upload(organizer, 'run.exe', 'MZ', 'application/octet-stream');
    assert.equal(bad.status, 400);
    assert.ok(bad.body.fieldErrors.attachment);
    assert.equal((await upload(other, 'x.pdf', 'X')).status, 404, 'other organizations cannot attach');

    const student = await makeUser({ name: 'Downloader' });
    const detail = await call(student, 'GET', `/events/${event.id}`);
    assert.equal(detail.body.attachments.length, 1);
    const attId = detail.body.attachments[0].id;
    const res = await fetch(`${base}/api/events/${event.id}/attachments/${attId}`, { headers: { Cookie: await sessionCookie(student.id) } });
    assert.equal(res.status, 200);
    assert.equal(await res.text(), 'HELLO');
    assert.match(res.headers.get('content-disposition'), /^attachment;/);
    assert.equal((await call(organizer, 'GET', `/organizer/events/${event.id}`)).body.attachments.length, 1, 'editor lists files');

    const draft = await call(organizer, 'POST', '/organizer/events', { organizationId: org.id, title: 'Secret draft' });
    const form = new FormData();
    form.append('file', new Blob(['D'], { type: 'text/plain' }), 'notes.txt');
    const draftUpload = await fetch(`${base}/api/organizer/events/${draft.body.id}/attachments`, {
      method: 'POST', headers: { 'X-Requested-With': 'KAISTEvents', Cookie: await sessionCookie(organizer.id) }, body: form,
    });
    const draftAtt = (await draftUpload.json())[0];
    const hidden = await fetch(`${base}/api/events/${draft.body.id}/attachments/${draftAtt.id}`, { headers: { Cookie: await sessionCookie(student.id) } });
    assert.equal(hidden.status, 404, 'draft files are hidden from students');

    const removed = await call(organizer, 'DELETE', `/organizer/events/${event.id}/attachments/${attId}`);
    assert.equal(removed.status, 200);
    assert.deepEqual(removed.body, []);
  });

  test('AT-20: announcement preview, confirm and idempotent retry', async () => {
    const preview = await call(admin, 'POST', '/admin/announcements/preview', { subject: 'Hello', body: 'World' });
    assert.equal(preview.status, 200);
    const key = randomUUID();
    const first = await call(admin, 'POST', '/admin/announcements', { subject: 'Hello', body: 'World', confirm: true, requestKey: key });
    const second = await call(admin, 'POST', '/admin/announcements', { subject: 'Hello', body: 'World', confirm: true, requestKey: key });
    assert.equal(first.status, 200);
    assert.equal(second.body.duplicate, true);
    const jobs = await mods.db.one(`SELECT COUNT(*) AS n FROM email_jobs WHERE trigger_id = ?`, [`announcement:${first.body.id}`]);
    assert.equal(Number(jobs.n), first.body.recipientCount);
    assert.equal(first.body.recipientCount, preview.body.recipientCount);
    const student = await makeUser({ name: 'NotAdmin' });
    assert.equal((await call(student, 'GET', '/admin/users')).status, 403);
  });
});
