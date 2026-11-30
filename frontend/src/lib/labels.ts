import type { Availability, Category, EnrollmentStatusValue, EventState, Language, Mode } from '../types/api';

export const CATEGORY_LABELS: Record<Category, string> = {
  ACADEMIC: 'Academic', CAREER: 'Career', CLUB: 'Club', SPORTS: 'Sports', CULTURE: 'Culture', SOCIAL: 'Social',
  SEMINAR: 'Seminar', WORKSHOP: 'Workshop', COMPETITION: 'Competition', OTHER: 'Other',
};

export const LANGUAGE_LABELS: Record<Language, string> = {
  ENGLISH: 'English', KOREAN: 'Korean', ENGLISH_KOREAN: 'English and Korean', OTHER: 'Other',
};

export const MODE_LABELS: Record<Mode, string> = { IN_PERSON: 'In person', ONLINE: 'Online', HYBRID: 'Hybrid' };

export const STATE_LABELS: Record<EventState, string> = {
  DRAFT: 'Draft', PUBLISHED: 'Published', REGISTRATION_CLOSED: 'Registration Closed', COMPLETED: 'Completed', CANCELLED: 'Cancelled',
};

/** Explicit availability text, never color alone (REQ-UI-02, REQ-UI-06). */
export const AVAILABILITY_LABELS: Record<Availability, string> = {
  OPEN: 'Open', FULL: 'Full – waitlist available', REGISTRATION_CLOSED: 'Registration Closed', COMPLETED: 'Completed',
  CANCELLED: 'Cancelled', DRAFT: 'Draft', DELETED: 'Deleted',
};

export const ENROLLMENT_LABELS: Record<EnrollmentStatusValue, string> = {
  REGISTERED: 'Registered', WAITLISTED: 'Waitlisted', STUDENT_CANCELLED: 'You cancelled', EVENT_CANCELLED: 'Event cancelled',
};

export const languageText = (language: Language | null, label?: string | null) =>
  !language ? '—' : language === 'OTHER' && label ? label : LANGUAGE_LABELS[language];

export function seatsText(e: { unlimited: boolean; capacity: number | null; registeredCount: number; freeSeats: number | null }) {
  if (e.unlimited) return `${e.registeredCount} registered · Unlimited capacity`;
  return `${e.registeredCount} / ${e.capacity ?? '—'} registered · ${e.freeSeats ?? 0} free`;
}
