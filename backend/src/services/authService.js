import { randomInt, randomUUID } from 'node:crypto';
import { db, transaction, isDuplicate } from '../db/pool.js';
import { now } from '../lib/clock.js';
import { FieldErrors, HttpError, badRequest, conflict, forbidden } from '../lib/errors.js';
import {
  dummyVerify, hashPassword, passwordError, randomToken, sha256, verifyPassword,
} from '../lib/passwords.js';
import { isKaistEmail, isString, len, normalizeEmail } from '../lib/validate.js';
import { enqueueEmail } from './emailService.js';
import { formatKst } from '../lib/time.js';

const CODE_TTL_MS = 10 * 60_000;
const RESEND_MS = 60_000;
const MAX_CODES_PER_HOUR = 5;
const MAX_CODE_ATTEMPTS = 5;
const LOGIN_WINDOW_MS = 15 * 60_000;
const MAX_LOGIN_FAILURES = 5;

const tooMany = (message, retryAfterSeconds) =>
  new HttpError(429, 'RATE_LIMITED', message, { retryAfterSeconds });

/** Name rule: 1..80 characters after trimming, not only whitespace (REQ-AUTH-01). */
export function nameError(name) {
  if (!isString(name) || name.trim() === '') return 'Name is required.';
  if (len(name.trim()) > 80) return 'Name must be at most 80 characters.';
  return null;
}

/* ------------------------------------------------------------ sessions */

export async function createSession(tx, userId) {
  const token = randomToken();
  const at = now();
  await tx.q(
    'INSERT INTO sessions (token_hash, user_id, created_at, last_seen_at, fresh_auth_at) VALUES (?, ?, ?, ?, ?)',
    [sha256(token), userId, at, at, at],
  );
  return token;
}

export async function deleteSession(tokenHash) {
  await db.q('DELETE FROM sessions WHERE token_hash = ?', [tokenHash]);
}

/* ------------------------------------------------------------ codes */

async function issueCode(email, purpose, { pendingName = null, deliver }) {
  const current = now();
  const recent = await db.q(
    `SELECT created_at FROM verification_codes
      WHERE email = ? AND purpose = ? AND created_at > ? ORDER BY created_at DESC`,
    [email, purpose, new Date(current.getTime() - 3_600_000)],
  );
  if (recent.length > 0) {
    const elapsed = current.getTime() - new Date(recent[0].created_at).getTime();
    if (elapsed < RESEND_MS) {
      const wait = Math.ceil((RESEND_MS - elapsed) / 1000);
      throw tooMany(`Please wait ${wait} seconds before requesting another code.`, wait);
    }
  }
  if (recent.length >= MAX_CODES_PER_HOUR) {
    throw tooMany('Too many code requests for this email. Try again later.', 3600);
  }

  const id = randomUUID();
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const expiresAt = new Date(current.getTime() + CODE_TTL_MS);
  await transaction(async (tx) => {
    // a new code supersedes older unconsumed codes for the same purpose
    await tx.q(
      `UPDATE verification_codes SET invalidated = 1 WHERE email = ? AND purpose = ? AND consumed_at IS NULL`,
      [email, purpose],
    );
    await tx.q(
      `INSERT INTO verification_codes (id, email, purpose, code_hash, pending_name, invalidated, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, email, purpose, sha256(`${id}:${code}`), pendingName, deliver ? 0 : 1, expiresAt, current],
    );
    if (deliver) {
      await enqueueEmail(tx, {
        to: email,
        triggerId: `code:${id}`,
        kind: 'CODE',
        subject: purpose === 'SIGNUP' ? 'Your KAIST Events signup code' : 'Your KAIST Events password reset code',
        text: `Your verification code is ${code}.\nIt expires at ${formatKst(expiresAt)} (10 minutes) and can be used once.\n\nIf you did not request this code, you can ignore this email.`,
        expiresAt,
      });
    } else if (purpose === 'SIGNUP') {
      await enqueueEmail(tx, {
        to: email,
        triggerId: `signup-exists:${id}`,
        kind: 'ACCOUNT_NOTICE',
        subject: 'KAIST Events: you already have an account',
        text: 'Someone (hopefully you) tried to sign up with this email, but an account already exists.\nUse "Log in" or "Forgot password" instead.',
        expiresAt,
      });
    }
  });
  return { expiresAt };
}

/**
 * Checks a code without consuming it. Wrong attempts are counted outside any transaction so
 * they persist (REQ-AUTH-05).
 */
async function checkCode(email, purpose, code) {
  const row = await db.one(
    `SELECT * FROM verification_codes WHERE email = ? AND purpose = ? AND consumed_at IS NULL AND invalidated = 0
      ORDER BY created_at DESC LIMIT 1`,
    [email, purpose],
  );
  const invalid = () => badRequest('The code is invalid or has expired.', { code: 'The code is invalid or has expired. Request a new code.' });
  if (!row || new Date(row.expires_at) <= now()) throw invalid();
  if (!isString(code) || sha256(`${row.id}:${code.trim()}`) !== row.code_hash) {
    const attempts = Number(row.attempts) + 1;
    await db.q('UPDATE verification_codes SET attempts = ?, invalidated = ? WHERE id = ?', [
      attempts, attempts >= MAX_CODE_ATTEMPTS ? 1 : 0, row.id,
    ]);
    if (attempts >= MAX_CODE_ATTEMPTS) {
      throw badRequest('Too many incorrect attempts.', { code: 'Too many incorrect attempts. Request a new code.' });
    }
    throw invalid();
  }
  return row;
}

async function consumeCode(tx, row) {
  const result = await tx.q(
    'UPDATE verification_codes SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL AND invalidated = 0',
    [now(), row.id],
  );
  if (result.affectedRows !== 1) throw badRequest('The code is no longer valid.', { code: 'The code is no longer valid.' });
}

/* ------------------------------------------------------------ signup */

export async function requestSignupCode(body) {
  const errors = new FieldErrors();
  const email = normalizeEmail(body?.email);
  const nError = nameError(body?.name);
  if (nError) errors.add('name', nError);
  if (!isKaistEmail(email)) errors.add('email', 'Use your @kaist.ac.kr email address.');
  errors.throwIfAny();
  const existing = await db.one('SELECT id FROM users WHERE email = ?', [email]);
  const { expiresAt } = await issueCode(email, 'SIGNUP', { pendingName: body.name.trim(), deliver: !existing });
  return { email, expiresAt: expiresAt.toISOString(), resendAfterSeconds: 60 };
}

export async function verifySignupCode(body) {
  const email = normalizeEmail(body?.email);
  const row = await checkCode(email, 'SIGNUP', body?.code);
  return { valid: true, name: row.pending_name, expiresAt: new Date(row.expires_at).toISOString() };
}

export async function completeSignup(body) {
  const email = normalizeEmail(body?.email);
  const errors = new FieldErrors();
  const pwError = passwordError(body?.password);
  if (pwError) errors.add('password', pwError);
  if (body?.consent !== true) errors.add('consent', 'You must accept the data-use notice.');
  errors.throwIfAny();
  const row = await checkCode(email, 'SIGNUP', body?.code);
  const name = (isString(body?.name) && !nameError(body.name) ? body.name : row.pending_name).trim();
  const passwordHash = await hashPassword(body.password);
  try {
    return await transaction(async (tx) => {
      await consumeCode(tx, row);
      const id = randomUUID();
      const at = now();
      // Student capabilities, active status, Private default visibility (REQ-AUTH-08)
      await tx.q(
        `INSERT INTO users (id, email, password_hash, name, status, is_admin, default_visibility, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'ACTIVE', 0, 'PRIVATE', ?, ?)`,
        [id, email, passwordHash, name, at, at],
      );
      const token = await createSession(tx, id);
      return { userId: id, token };
    });
  } catch (error) {
    if (isDuplicate(error)) throw conflict('ACCOUNT_EXISTS', 'An account with this email already exists. Log in instead.');
    throw error;
  }
}

/* ------------------------------------------------------------ login */

export async function login(body, sourceIp) {
  const email = normalizeEmail(body?.email);
  const password = isString(body?.password) ? body.password : '';
  const ip = String(sourceIp ?? 'unknown').slice(0, 64);
  // no real address is longer than 254 characters (and login_failures.email holds at most 254)
  if (email.length > 254) throw new HttpError(401, 'INVALID_CREDENTIALS', 'The email or password is incorrect.');
  const windowStart = new Date(now().getTime() - LOGIN_WINDOW_MS);
  const failures = await db.q(
    'SELECT created_at FROM login_failures WHERE email = ? AND source_ip = ? AND created_at > ? ORDER BY created_at',
    [email, ip, windowStart],
  );
  if (failures.length >= MAX_LOGIN_FAILURES) {
    const unlock = new Date(failures[failures.length - 1].created_at).getTime() + LOGIN_WINDOW_MS;
    const wait = Math.max(1, Math.ceil((unlock - now().getTime()) / 1000));
    throw tooMany('Too many failed attempts. Try again in 15 minutes.', wait);
  }
  const user = email ? await db.one('SELECT * FROM users WHERE email = ?', [email]) : null;
  const ok = user ? await verifyPassword(password, user.password_hash) : await dummyVerify(password);
  if (!ok) {
    await db.q('INSERT INTO login_failures (email, source_ip, created_at) VALUES (?, ?, ?)', [email, ip, now()]);
    throw new HttpError(401, 'INVALID_CREDENTIALS', 'The email or password is incorrect.');
  }
  if (user.status !== 'ACTIVE') {
    await db.q('DELETE FROM sessions WHERE user_id = ?', [user.id]);
    throw forbidden('This account is suspended. Contact an administrator.', 'ACCOUNT_SUSPENDED');
  }
  const token = await createSession(db, user.id);
  return { userId: user.id, token };
}

/* ------------------------------------------------------------ recovery */

export async function requestRecovery(body) {
  const email = normalizeEmail(body?.email);
  if (!isKaistEmail(email)) throw badRequest('Enter a valid KAIST email.', { email: 'Use your @kaist.ac.kr email address.' });
  const user = await db.one('SELECT id, status FROM users WHERE email = ?', [email]);
  // neutral response; a code is delivered only to an existing active account (REQ-AUTH-11)
  await issueCode(email, 'RECOVERY', { deliver: Boolean(user && user.status === 'ACTIVE') });
  return { message: 'If an eligible account exists for this email, a reset code has been sent.' };
}

export async function resetPassword(body) {
  const email = normalizeEmail(body?.email);
  const pwError = passwordError(body?.password);
  if (pwError) throw badRequest('Please correct the highlighted fields.', { password: pwError });
  const row = await checkCode(email, 'RECOVERY', body?.code);
  const user = await db.one('SELECT id FROM users WHERE email = ? AND status = ?', [email, 'ACTIVE']);
  if (!user) throw badRequest('The code is invalid or has expired.', { code: 'The code is invalid or has expired.' });
  const passwordHash = await hashPassword(body.password);
  await transaction(async (tx) => {
    await consumeCode(tx, row);
    await tx.q('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?', [passwordHash, now(), user.id]);
    await tx.q('DELETE FROM sessions WHERE user_id = ?', [user.id]); // REQ-AUTH-13
  });
  return { message: 'Your password has been reset. Log in with the new password.' };
}

/* ------------------------------------------------------------ authenticated */

export async function changePassword(user, session, body) {
  const errors = new FieldErrors();
  const pwError = passwordError(body?.newPassword);
  if (pwError) errors.add('newPassword', pwError);
  errors.throwIfAny();
  const row = await db.one('SELECT password_hash FROM users WHERE id = ?', [user.id]);
  if (!(await verifyPassword(isString(body?.currentPassword) ? body.currentPassword : '', row.password_hash))) {
    throw badRequest('Please correct the highlighted fields.', { currentPassword: 'The current password is incorrect.' });
  }
  const passwordHash = await hashPassword(body.newPassword);
  await transaction(async (tx) => {
    await tx.q('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?', [passwordHash, now(), user.id]);
    await tx.q('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?', [user.id, session.tokenHash]); // REQ-AUTH-15
  });
  return { message: 'Password changed. Other sessions were signed out.' };
}

/** Confirms the password again to unlock sensitive Admin actions for ten minutes. */
export async function reauthenticate(user, session, body) {
  const row = await db.one('SELECT password_hash FROM users WHERE id = ?', [user.id]);
  if (!(await verifyPassword(isString(body?.password) ? body.password : '', row.password_hash))) {
    throw badRequest('The password is incorrect.', { password: 'The password is incorrect.' });
  }
  await db.q('UPDATE sessions SET fresh_auth_at = ? WHERE token_hash = ?', [now(), session.tokenHash]);
  return { confirmedAt: now().toISOString() };
}
