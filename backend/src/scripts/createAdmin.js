/**
 * Provision (or promote) an Admin account – REQ-SEC-16, SRS 2.7 "Admin provisioning".
 * Credentials come from environment variables so nothing reusable is stored in the repo.
 *
 *   ADMIN_EMAIL=admin@kaist.ac.kr ADMIN_NAME="Admin" ADMIN_PASSWORD="long password" npm run create-admin
 */
import { randomUUID } from 'node:crypto';
import { closePool, db, migrate } from '../db/pool.js';
import { hashPassword, passwordError } from '../lib/passwords.js';
import { isKaistEmail, normalizeEmail } from '../lib/validate.js';

const email = normalizeEmail(process.env.ADMIN_EMAIL);
const name = (process.env.ADMIN_NAME ?? 'Administrator').trim();
const password = process.env.ADMIN_PASSWORD ?? '';

async function run() {
  if (!isKaistEmail(email)) throw new Error('ADMIN_EMAIL must be an @kaist.ac.kr address.');
  await migrate();
  const existing = await db.one('SELECT id FROM users WHERE email = ?', [email]);
  if (existing) {
    await db.q(`UPDATE users SET is_admin = 1, status = 'ACTIVE' WHERE id = ?`, [existing.id]);
    console.log(`Existing account ${email} is now an active Admin.`);
    return;
  }
  const error = passwordError(password);
  if (error) throw new Error(`ADMIN_PASSWORD: ${error}`);
  const at = new Date();
  await db.q(
    `INSERT INTO users (id, email, password_hash, name, status, is_admin, default_visibility, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'ACTIVE', 1, 'PRIVATE', ?, ?)`,
    [randomUUID(), email, await hashPassword(password), name || 'Administrator', at, at],
  );
  console.log(`Admin account ${email} created.`);
}

run()
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(() => closePool());
