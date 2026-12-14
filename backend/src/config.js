import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Load backend/.env (if present). Variables already set in the shell take precedence.
const ENV_FILE = fileURLToPath(new URL('../.env', import.meta.url));
if (existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);

/** Builds a URL from DB_HOST / DB_PORT / DB_USER / DB_PASSWORD / DB_NAME when DATABASE_URL is not given. */
function urlFromParts() {
  const { DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME } = process.env;
  if (!DB_USER && !DB_PASSWORD && !DB_HOST && !DB_NAME) return null;
  const user = encodeURIComponent(DB_USER ?? 'postgres');
  const password = DB_PASSWORD ? `:${encodeURIComponent(DB_PASSWORD)}` : '';
  return `postgresql://${user}${password}@${DB_HOST ?? 'localhost'}:${DB_PORT ?? 5432}/${DB_NAME ?? 'postgres'}`;
}

/** If DATABASE_PASSWORD is given separately, insert it into a URL that has none (URL-encoded). */
function withSeparatePassword(url) {
  const password = process.env.DATABASE_PASSWORD;
  if (!url || !password) return url;
  try {
    const parsed = new URL(url);
    if (!parsed.password) parsed.password = encodeURIComponent(password);
    return parsed.toString();
  } catch {
    return url;
  }
}

/**
 * Central runtime configuration.
 *
 * ┌────────────────────────────────────────────────────────────────────────────┐
 * │ DATABASE_URL: the one place the DB (PostgreSQL / Supabase) address lives. │
 * │ Priority: DATABASE_URL (shell or backend/.env, + optional DATABASE_PASSWORD)│
 * │         → DB_HOST/DB_PORT/DB_USER/DB_PASSWORD/DB_NAME (.env)              │
 * │         → the local default below.                                        │
 * │ Supabase: Dashboard → Connect → "Session pooler" connection string, e.g.  │
 * │ postgresql://postgres.<ref>:<password>@aws-1-<region>.pooler.supabase.com:5432/postgres
 * └────────────────────────────────────────────────────────────────────────────┘
 */
export const DATABASE_URL =
  withSeparatePassword(process.env.DATABASE_URL) || urlFromParts() || 'postgresql://postgres:postgres@localhost:5432/kaist_events';

// `npm run dev` means local development unless NODE_ENV is set explicitly. Without this, a
// fresh terminal would start in production mode and redirect http://localhost to https.
const mode = process.env.NODE_ENV || (process.env.npm_lifecycle_event === 'dev' ? 'development' : undefined);
/** 'development' | 'test' | 'production' (anything else is treated as production) */
export const RUNTIME_MODE = mode === 'development' || mode === 'test' ? mode : 'production';
export const IS_PRODUCTION = RUNTIME_MODE === 'production';

export const PORT = Number(process.env.PORT ?? 4000);

/** Public base URL of the frontend; used for links inside emails. */
export const APP_BASE_URL = (process.env.APP_BASE_URL ?? 'http://localhost:5173').replace(/\/$/, '');

/** Allowed browser origin for CORS (the frontend). */
export const FRONTEND_ORIGIN = process.env.FRONTEND_ORIGIN ?? APP_BASE_URL;

/** Known SMTP servers by sender domain (TLS on port 465). */
const SMTP_PRESETS = { 'gmail.com': 'smtp.gmail.com', 'naver.com': 'smtp.naver.com' };

/**
 * Builds an SMTP URL from SMTP_USER / SMTP_PASSWORD (+ optional SMTP_HOST / SMTP_PORT),
 * so credentials need no manual URL-encoding.
 */
function smtpFromParts() {
  const user = (process.env.SMTP_USER ?? '').trim();
  let password = process.env.SMTP_PASSWORD ?? '';
  if (!user || !password) return '';
  const domain = user.split('@')[1]?.toLowerCase() ?? '';
  const host = process.env.SMTP_HOST || SMTP_PRESETS[domain];
  if (!host) return '';
  if (domain === 'gmail.com') password = password.replace(/\s+/g, ''); // Google shows app passwords with spaces
  const port = Number(process.env.SMTP_PORT ?? 465);
  const scheme = port === 465 ? 'smtps' : 'smtp';
  return `${scheme}://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${host}:${port}`;
}

/**
 * Email transport. When empty, an in-memory "email sink" is used instead (REQ-QUAL-08).
 * Either set SMTP_USER + SMTP_PASSWORD (gmail.com / naver.com auto-detected; otherwise also
 * SMTP_HOST) or a full SMTP_URL such as smtps://user:pass@smtp.example.com:465.
 */
export const SMTP_URL = process.env.SMTP_URL || smtpFromParts();
/** Providers such as Gmail/Naver require the From address to be the authenticated account. */
export const MAIL_FROM = process.env.MAIL_FROM
  || (process.env.SMTP_USER ? `KAIST Events <${process.env.SMTP_USER.trim()}>` : 'KAIST Events <no-reply@kaist-events.local>');

/** Redirect HTTP to HTTPS in production (REQ-COM-01). Set FORCE_HTTPS=false to disable. */
export const FORCE_HTTPS = IS_PRODUCTION && process.env.FORCE_HTTPS !== 'false';

/** Background worker intervals (ms). Lifecycle must run at least once per minute. */
export const LIFECYCLE_INTERVAL_MS = Number(process.env.LIFECYCLE_INTERVAL_MS ?? 30_000);
export const EMAIL_INTERVAL_MS = Number(process.env.EMAIL_INTERVAL_MS ?? 10_000);

/** Optional LibreTranslate-compatible provider for event content translation. */
export const TRANSLATION_URL = (process.env.TRANSLATION_URL ?? '').trim();
export const TRANSLATION_API_KEY = process.env.TRANSLATION_API_KEY ?? '';

export const SESSION_COOKIE = 'ke_sid';
export const SESSION_IDLE_MS = 30 * 60 * 1000;
export const SESSION_ABSOLUTE_MS = 24 * 60 * 60 * 1000;
export const FRESH_AUTH_MS = 10 * 60 * 1000;
