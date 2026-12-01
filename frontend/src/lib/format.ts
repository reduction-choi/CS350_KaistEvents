/** KST formatting helpers (REQ-UI-03, REQ-I18N-04): four-digit year, ISO date order, explicit KST. */

const parts = (value: string | Date) => {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  const list = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short',
  }).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) => list.find((p) => p.type === type)?.value ?? '';
  return { y: get('year'), m: get('month'), d: get('day'), h: get('hour'), min: get('minute'), wd: get('weekday') };
};

export function formatKst(value: string | null | undefined) {
  if (!value) return '—';
  const p = parts(value);
  return p ? `${p.y}-${p.m}-${p.d} (${p.wd}) ${p.h}:${p.min} KST` : '—';
}

export function formatKstDate(value: string | null | undefined) {
  if (!value) return '—';
  const p = parts(value);
  return p ? `${p.y}-${p.m}-${p.d}` : '—';
}

/** "2026-10-20 (Tue) 16:00 – 18:00 KST" or a two-date range for multi-day events. */
export function formatKstRange(start: string | null | undefined, end: string | null | undefined) {
  if (!start || !end) return formatKst(start ?? end);
  const a = parts(start);
  const b = parts(end);
  if (!a || !b) return '—';
  if (a.y === b.y && a.m === b.m && a.d === b.d) return `${a.y}-${a.m}-${a.d} (${a.wd}) ${a.h}:${a.min} – ${b.h}:${b.min} KST`;
  return `${a.y}-${a.m}-${a.d} ${a.h}:${a.min} – ${b.y}-${b.m}-${b.d} ${b.h}:${b.min} KST`;
}

/** ISO instant -> value for <input type="datetime-local"> interpreted as KST. */
export function toKstInput(value: string | null | undefined) {
  if (!value) return '';
  const p = parts(value);
  return p ? `${p.y}-${p.m}-${p.d}T${p.h}:${p.min}` : '';
}

/** True for a complete, real KST wall-clock value "YYYY-MM-DDTHH:MM" (rejects 2026-02-30T10:00, 24:00). */
export function isKstInput(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return false;
  const date = new Date(`${value}:00+09:00`);
  return Number.isFinite(date.getTime()) && toKstInput(date.toISOString()) === value;
}

/** datetime-local style value (KST wall clock) -> ISO instant; null when empty or not a valid date and time. */
export function fromKstInput(value: string) {
  if (!value || !isKstInput(value)) return null;
  return new Date(`${value}:00+09:00`).toISOString();
}
