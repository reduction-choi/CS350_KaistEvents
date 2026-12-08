/** Small server-side validation helpers (REQ-SEC-05). */

/** Unicode-aware length (counts code points, not UTF-16 units). */
export const len = (value) => [...String(value)].length;

export const isString = (value) => typeof value === 'string';

export function normalizeEmail(value) {
  return isString(value) ? value.trim().toLowerCase() : '';
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const isEmail = (value) => isString(value) && value.length <= 254 && EMAIL_RE.test(value.trim());

/** Exact domain kaist.ac.kr; subdomains and other domains are rejected (REQ-AUTH-01/02). */
export function isKaistEmail(normalized) {
  if (!isEmail(normalized)) return false;
  const at = normalized.lastIndexOf('@');
  return normalized.slice(at + 1) === 'kaist.ac.kr';
}

export function isHttpsUrl(value, maxLength = 500) {
  if (!isString(value) || len(value) > maxLength) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && Boolean(url.hostname);
  } catch {
    return false;
  }
}

/** Optional trimmed text: returns null for empty. */
export function optionalText(value) {
  if (value === undefined || value === null) return null;
  if (!isString(value)) return undefined; // invalid marker
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

const INSTANT_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;
export const MIN_YEAR = 2000;
export const MAX_YEAR = 2100;

/**
 * ISO 8601 instant with a time zone, e.g. 2027-03-10T03:00:00.000Z or 2027-03-10T12:00+09:00.
 * Returns null for empty, a Date, or undefined (invalid). Rejected: bare numbers ("2026"),
 * dates JavaScript would roll over (2026-02-30, 24:00), and years outside 2000-2100, which
 * could not be stored or formatted reliably.
 */
export function parseInstant(value) {
  if (value === null || value === undefined || value === '') return null;
  if (!isString(value)) return undefined;
  const text = value.trim();
  const m = INSTANT_RE.exec(text);
  if (!m) return undefined;
  const [, y, mo, d, h, mi, s = '00', zone] = m;
  if (Number(y) < MIN_YEAR || Number(y) > MAX_YEAR) return undefined;
  const date = new Date(text);
  if (!Number.isFinite(date.getTime())) return undefined;
  const offset = zone === 'Z' ? 0 : (zone[0] === '-' ? -1 : 1) * (Number(zone.slice(1, 3)) * 60 + Number(zone.slice(4, 6)));
  const wall = new Date(date.getTime() + offset * 60_000);
  const same = wall.getUTCFullYear() === Number(y) && wall.getUTCMonth() + 1 === Number(mo) && wall.getUTCDate() === Number(d)
    && wall.getUTCHours() === Number(h) && wall.getUTCMinutes() === Number(mi) && wall.getUTCSeconds() === Number(s);
  return same ? date : undefined;
}

/** True when a string, or any string or key inside an object or array, contains U+0000. */
export function containsNul(value, depth = 0) {
  if (typeof value === 'string') return value.includes('\u0000');
  if (!value || typeof value !== 'object' || depth > 32) return false;
  return Object.entries(value).some(([key, item]) => key.includes('\u0000') || containsNul(item, depth + 1));
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isId = (value) => isString(value) && UUID_RE.test(value);

export function parsePage(value) {
  if (value === undefined) return 1;
  const page = Number(value);
  return Number.isInteger(page) && page >= 1 && page <= 100000 ? page : 1;
}

export function listParam(value) {
  if (value === undefined || value === '') return [];
  const raw = Array.isArray(value) ? value : String(value).split(',');
  return raw.map((v) => String(v).trim()).filter(Boolean);
}
