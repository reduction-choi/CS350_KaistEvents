import { db } from '../db/pool.js';
import { now } from '../lib/clock.js';
import { sha256 } from '../lib/passwords.js';
import { forbidden, unauthorized } from '../lib/errors.js';
import {
  FRESH_AUTH_MS, IS_PRODUCTION, SESSION_ABSOLUTE_MS, SESSION_COOKIE, SESSION_IDLE_MS,
} from '../config.js';

export function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    const key = part.slice(0, index).trim();
    try {
      out[key] = decodeURIComponent(part.slice(index + 1).trim());
    } catch {
      out[key] = '';
    }
  }
  return out;
}

/** HttpOnly + Secure + SameSite session cookie (REQ-SEC-04). */
export function setSessionCookie(res, token) {
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: IS_PRODUCTION,
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_ABSOLUTE_MS,
  });
}

export function clearSessionCookie(res) {
  res.clearCookie(SESSION_COOKIE, { httpOnly: true, secure: IS_PRODUCTION, sameSite: 'lax', path: '/' });
}

function mapUser(row) {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    status: row.status,
    isAdmin: Boolean(row.is_admin),
    defaultVisibility: row.default_visibility,
  };
}

/**
 * Loads the server-recognized session (if any). Expired sessions are deleted:
 * 30 minutes of inactivity or 24 hours since login (REQ-AUTH-12).
 */
export async function loadSession(req, _res, next) {
  try {
    const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    if (!token) return next();
    const tokenHash = sha256(token);
    const row = await db.one(
      `SELECT u.*, s.created_at AS session_created_at, s.last_seen_at AS session_last_seen_at,
              s.fresh_auth_at AS session_fresh_auth_at
         FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`,
      [tokenHash],
    );
    if (!row) return next();
    const current = now().getTime();
    const expired = current - new Date(row.session_last_seen_at).getTime() > SESSION_IDLE_MS
      || current - new Date(row.session_created_at).getTime() > SESSION_ABSOLUTE_MS;
    if (expired) {
      await db.q('DELETE FROM sessions WHERE token_hash = ?', [tokenHash]);
      return next();
    }
    if (row.status !== 'ACTIVE') {
      // suspended accounts lose every session immediately (REQ-AUTH-14, REQ-SEC-15)
      await db.q('DELETE FROM sessions WHERE user_id = ?', [row.id]);
      req.suspendedSession = true;
      return next();
    }
    if (current - new Date(row.session_last_seen_at).getTime() > 60_000) {
      await db.q('UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?', [now(), tokenHash]);
    }
    req.user = mapUser(row);
    req.session = { tokenHash, freshAuthAt: new Date(row.session_fresh_auth_at) };
    return next();
  } catch (error) {
    return next(error);
  }
}

export function requireAuth(req, _res, next) {
  if (req.user) return next();
  if (req.suspendedSession) return next(forbidden('This account is suspended.', 'ACCOUNT_SUSPENDED'));
  return next(unauthorized());
}

export function requireAdmin(req, _res, next) {
  if (!req.user) return next(unauthorized());
  if (!req.user.isAdmin) return next(forbidden());
  return next();
}

/** Fresh credential confirmation within ten minutes (REQ-SEC-13). */
export function requireFreshAuth(req, _res, next) {
  const fresh = req.session && now().getTime() - req.session.freshAuthAt.getTime() <= FRESH_AUTH_MS;
  if (fresh) return next();
  return next(forbidden('Please confirm your password to continue.', 'REAUTH_REQUIRED'));
}

/**
 * CSRF defense for state-changing requests (REQ-SEC-04): a custom header that cross-site
 * forms cannot send, plus SameSite cookies and a restrictive CORS origin.
 */
export function csrfGuard(req, _res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.get('x-requested-with') === 'KAISTEvents') return next();
  return next(forbidden('Missing request header.', 'CSRF_REJECTED'));
}
