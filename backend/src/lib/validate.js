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

export function parseInstant(value) {
  if (value === null || value === undefined || value === '') return null;
  if (!isString(value)) return undefined;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : undefined;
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
