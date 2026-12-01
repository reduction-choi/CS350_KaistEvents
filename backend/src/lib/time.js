import { cancellationDeadline } from '../myEventsService.js';

/** KST calendar date (YYYY-MM-DD) of an instant. */
export function kstDate(value) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(value));
}

/** 00:00 KST of a YYYY-MM-DD date as a Date instant. */
export function kstMidnight(dateString) {
  return new Date(`${dateString}T00:00:00+09:00`);
}

/** Human readable KST timestamp, e.g. "2026-10-20 16:00 KST" (REQ-UI-03, REQ-I18N-04). */
export function formatKst(value) {
  if (!value) return '-';
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(value));
  const p = (t) => parts.find((x) => x.type === t)?.value ?? '';
  return `${p('year')}-${p('month')}-${p('day')} ${p('hour')}:${p('minute')} KST`;
}

/**
 * Student cancellation cutoff: 00:00 KST on the event start date (BR-08).
 * Reuses the implementation from the existing My Events module.
 */
export function cancellationCutoff(startAt) {
  return new Date(cancellationDeadline(new Date(startAt).toISOString()));
}

export const iso = (value) => (value ? new Date(value).toISOString() : null);

export const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** True for a real YYYY-MM-DD calendar date (rejects 2026-13-45 and 2026-02-30). */
export function isCalendarDate(value) {
  if (typeof value !== 'string' || !DATE_ONLY.test(value)) return false;
  const instant = kstMidnight(value);
  return !Number.isNaN(instant.getTime()) && kstDate(instant) === value;
}
