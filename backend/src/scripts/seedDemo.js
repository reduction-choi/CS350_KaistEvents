/**
 * Development-only demo data: organizations, an organizer, students and published events.
 * Refuses to run when NODE_ENV is not development/test. All demo accounts share the password
 * printed at the end (never use this in production).
 *
 *   NODE_ENV=development npm run seed
 */
import { randomUUID } from 'node:crypto';
import { closePool, db, migrate } from '../db/pool.js';
import { hashPassword } from '../lib/passwords.js';
import { IS_PRODUCTION } from '../config.js';

const PASSWORD = 'demo-password-1234';
// 1x1 PNG used as a placeholder event image
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

async function upsertUser(email, name, { admin = false } = {}, hash) {
  const existing = await db.one('SELECT id FROM users WHERE email = ?', [email]);
  if (existing) return existing.id;
  const id = randomUUID();
  const at = new Date();
  await db.q(
    `INSERT INTO users (id, email, password_hash, name, status, is_admin, default_visibility, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'ACTIVE', ?, 'PRIVATE', ?, ?)`,
    [id, email, hash, name, admin ? 1 : 0, at, at],
  );
  return id;
}

async function upsertOrg(name, type, affiliationId = null) {
  const existing = await db.one('SELECT id FROM organizations WHERE name = ?', [name]);
  if (existing) return existing.id;
  const id = randomUUID();
  await db.q(
    `INSERT INTO organizations (id, name, type, contact_email, affiliation_id, active, created_at, updated_at)
     VALUES (?, ?, ?, 'events@kaist.ac.kr', ?, 1, ?, ?)`,
    [id, name, type, affiliationId, new Date(), new Date()],
  );
  return id;
}

async function run() {
  if (IS_PRODUCTION) throw new Error('Refusing to seed demo data: set NODE_ENV=development.');
  await migrate();
  const hash = await hashPassword(PASSWORD);
  await upsertUser('admin@kaist.ac.kr', 'Demo Admin', { admin: true }, hash);
  const organizerId = await upsertUser('organizer@kaist.ac.kr', 'Demo Organizer', {}, hash);
  await upsertUser('student1@kaist.ac.kr', 'Kim Minseo', {}, hash);
  await upsertUser('student2@kaist.ac.kr', 'Lee Jiwoo', {}, hash);

  const cs = await upsertOrg('School of Computing', 'DEPARTMENT');
  const club = await upsertOrg('Board Game Club', 'CLUB', cs);
  for (const orgId of [cs, club]) {
    const held = await db.one(`SELECT id FROM organizer_assignments WHERE organization_id = ? AND status <> 'REVOKED'`, [orgId]);
    if (!held) {
      await db.q(
        `INSERT INTO organizer_assignments (id, user_id, organization_id, status, created_at, updated_at) VALUES (?, ?, ?, 'ACTIVE', ?, ?)`,
        [randomUUID(), organizerId, orgId, new Date(), new Date()],
      );
    }
  }

  const imageId = randomUUID();
  await db.q(
    `INSERT INTO images (id, owner_id, mime_type, width, height, byte_size, data, created_at) VALUES (?, ?, 'image/png', 1, 1, ?, ?, ?)`,
    [imageId, organizerId, PNG.length, PNG, new Date()],
  );
  const day = 86_400_000;
  const base = Date.now();
  const events = [
    { org: cs, title: 'AI Research Seminar', category: 'SEMINAR', language: 'ENGLISH', mode: 'IN_PERSON', venue: 'E3-1 Room 1501', capacity: 40, unlimited: 0, start: 5 },
    { org: club, title: 'Board Game Night', category: 'CLUB', language: 'KOREAN', mode: 'IN_PERSON', venue: 'Taeul-gwan 2F', capacity: 2, unlimited: 0, start: 7 },
    { org: cs, title: 'Culture Exchange (online)', category: 'CULTURE', language: 'ENGLISH_KOREAN', mode: 'ONLINE', venue: null, meetingUrl: 'https://meet.example.com/kaist', capacity: null, unlimited: 1, start: 10 },
  ];
  for (const e of events) {
    if (await db.one('SELECT id FROM events WHERE title = ?', [e.title])) continue;
    const start = new Date(base + e.start * day);
    await db.q(
      `INSERT INTO events (id, organization_id, creator_id, title, description, category, language, mode, venue, meeting_url,
         capacity, unlimited, start_at, end_at, registration_deadline, contact_email, image_id, image_alt, state,
         revision, schedule_revision, published_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'events@kaist.ac.kr', ?, 'Event banner', 'PUBLISHED', 2, 1, ?, ?, ?)`,
      [randomUUID(), e.org, organizerId, e.title, `Demo event: ${e.title}.`, e.category, e.language, e.mode, e.venue, e.meetingUrl ?? null,
        e.capacity, e.unlimited, start, new Date(start.getTime() + 2 * 3_600_000), new Date(start.getTime() - day), imageId,
        new Date(), new Date(), new Date()],
    );
  }
  console.log('Demo data ready. Accounts (password: %s):', PASSWORD);
  console.log('  admin@kaist.ac.kr (Admin), organizer@kaist.ac.kr (Organizer), student1@kaist.ac.kr, student2@kaist.ac.kr');
}

run()
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(() => closePool());
