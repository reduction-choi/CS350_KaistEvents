import { isActiveEnrollment } from './myEventsStore.js';

const TABS = new Set(['upcoming', 'past', 'cancelled']);
const ENROLLMENT_CANCELLED = new Set(['STUDENT_CANCELLED', 'EVENT_CANCELLED']);
const PAGE_SIZE = 50;

function getEnrollment(store, id, userId) {
  return store.enrollments.find((entry) => entry.id === id && entry.userId === userId);
}

function getEvent(store, enrollment) {
  return store.events.find((event) => event.id === enrollment.eventId);
}

function getOrganizationName(store, event) {
  return store.organizations.find(({ id }) => id === event.organizationId)?.name ?? '';
}

function historicalEndAt(event) {
  return event.completedSnapshot?.endAt ?? event.endAt;
}

function tabFor(enrollment, event, now) {
  if (ENROLLMENT_CANCELLED.has(enrollment.status)) return 'cancelled';
  if (!isActiveEnrollment(enrollment.status) || event.state === 'CANCELLED') return null;
  const endAt = historicalEndAt(event);
  if (event.deletedAt && Date.parse(endAt) > now.getTime()) return null;
  return Date.parse(endAt) > now.getTime() ? 'upcoming' : 'past';
}

function compareId(left, right) {
  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
}

function waitlistPosition(store, enrollment) {
  if (enrollment.status !== 'WAITLISTED') return null;
  // DB-backed list queries can supply positions without loading the whole queue.
  if (store.waitlistPositions?.has(enrollment.id)) return store.waitlistPositions.get(enrollment.id);
  const activeWaitlist = store.enrollments
    .filter((entry) => entry.eventId === enrollment.eventId && entry.status === 'WAITLISTED')
    .sort((left, right) => {
      const timeDifference = Date.parse(left.enqueuedAt) - Date.parse(right.enqueuedAt);
      return timeDifference || compareId(left, right);
    });
  return activeWaitlist.findIndex(({ id }) => id === enrollment.id) + 1;
}

function displayEvent(store, event, tab) {
  const snapshot = event.completedSnapshot;
  const useSnapshot = Boolean(snapshot && tab === 'past');
  const source = useSnapshot ? snapshot : event;
  const organizationName = useSnapshot ? snapshot.organizationName : getOrganizationName(store, event);

  if (event.deletedAt) {
    return {
      title: source.title,
      organizationName,
      startAt: source.startAt,
      endAt: source.endAt,
      deleted: true,
    };
  }

  return {
    title: source.title,
    organizationName,
    startAt: source.startAt,
    endAt: source.endAt,
    location: source.location,
    deleted: false,
    state: event.state,
    cancelledAt: event.cancelledAt,
    cancellationReason: event.state === 'CANCELLED' ? event.cancellationReason : null,
  };
}

function serializeEnrollment(store, enrollment, event, tab, now, includeAnswers) {
  const result = {
    enrollmentId: enrollment.id,
    tab,
    status: enrollment.status,
    visibility: enrollment.visibility,
    enqueuedAt: enrollment.enqueuedAt,
    registeredAt: enrollment.registeredAt,
    promotedAt: enrollment.promotedAt,
    cancelledAt: enrollment.cancelledAt,
    event: displayEvent(store, event, tab),
    visibilityEditable: !event.deletedAt
      && event.state !== 'CANCELLED'
      && isActiveEnrollment(enrollment.status)
      && now.getTime() < Date.parse(event.endAt),
  };

  if (!event.deletedAt) {
    result.cancellationDeadline = cancellationDeadline(event.startAt);
    result.waitlistPosition = isActiveEnrollment(enrollment.status) && now.getTime() < Date.parse(event.endAt)
      ? waitlistPosition(store, enrollment)
      : null;
  } else {
    result.waitlistPosition = null;
  }

  if (tab === 'cancelled') {
    result.cancellation = {
      status: enrollment.status,
      cancelledAt: enrollment.cancelledAt,
      eventReason: event.state === 'CANCELLED' && !event.deletedAt ? event.cancellationReason : null,
    };
  }
  if (includeAnswers && !event.deletedAt) {
    result.answers = enrollment.answers.map(({ question, answer }) => ({ question, answer }));
  }
  return result;
}

export function cancellationDeadline(startAt) {
  const date = new Date(startAt);
  if (!Number.isFinite(date.getTime())) throw new Error('Invalid event start time');
  const kstDate = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
  return new Date(`${kstDate}T00:00:00+09:00`).toISOString();
}

export function listMyEvents(store, userId, tab, page, now = new Date()) {
  if (!TABS.has(tab)) throw new TypeError('Invalid tab');
  if (!Number.isInteger(page) || page < 1) throw new TypeError('Invalid page');

  const eventIndex = new Map(store.events.map((event) => [event.id, event]));
  const matches = store.enrollments
    .filter((entry) => entry.userId === userId)
    .map((enrollment) => ({ enrollment, event: eventIndex.get(enrollment.eventId) }))
    .filter(({ event }) => Boolean(event))
    .filter(({ enrollment, event }) => tabFor(enrollment, event, now) === tab);

  matches.sort((left, right) => {
    let order;
    if (tab === 'upcoming') {
      order = Date.parse(left.event.startAt) - Date.parse(right.event.startAt);
    } else if (tab === 'past') {
      order = Date.parse(historicalEndAt(right.event)) - Date.parse(historicalEndAt(left.event));
    } else {
      order = Date.parse(right.enrollment.cancelledAt) - Date.parse(left.enrollment.cancelledAt);
    }
    return order || compareId(left.enrollment, right.enrollment);
  });

  const total = matches.length;
  const offset = (page - 1) * PAGE_SIZE;
  return {
    items: matches.slice(offset, offset + PAGE_SIZE).map(({ enrollment, event }) =>
      serializeEnrollment(store, enrollment, event, tab, now, false)),
    page,
    pageSize: PAGE_SIZE,
    total,
    totalPages: Math.ceil(total / PAGE_SIZE),
  };
}

export function getMyEventDetail(store, userId, enrollmentId, now = new Date()) {
  const enrollment = getEnrollment(store, enrollmentId, userId);
  if (!enrollment) return null;
  const event = getEvent(store, enrollment);
  if (!event) return null;
  const tab = tabFor(enrollment, event, now) ?? (ENROLLMENT_CANCELLED.has(enrollment.status) ? 'cancelled' : 'past');
  return serializeEnrollment(store, enrollment, event, tab, now, true);
}

export function changeVisibility(store, userId, enrollmentId, visibility, now = new Date()) {
  if (visibility !== 'PRIVATE' && visibility !== 'PUBLIC') {
    return { kind: 'invalid' };
  }
  const enrollment = getEnrollment(store, enrollmentId, userId);
  if (!enrollment) return { kind: 'not-found' };
  const event = getEvent(store, enrollment);
  if (
    !isActiveEnrollment(enrollment.status)
    || !event
    || event.state === 'CANCELLED'
    || event.deletedAt
    || now.getTime() >= Date.parse(event.endAt)
  ) {
    return { kind: 'not-editable' };
  }
  enrollment.visibility = visibility;
  const detail = getMyEventDetail(store, userId, enrollmentId, now);
  return { kind: 'updated', detail };
}

export function canReadHistoricalEnrollment(store, user, enrollment) {
  if (user.accountStatus !== 'ACTIVE') return false;
  if (enrollment.userId === user.id) return true;
  if (user.role === 'ADMIN') return true;
  if (user.role !== 'STUDENT') return false;
  const event = getEvent(store, enrollment);
  return Boolean(event && store.organizerAssignments.some((assignment) =>
    assignment.userId === user.id
    && assignment.organizationId === event.organizationId
    && assignment.status === 'ACTIVE'));
}

export function getHistoricalEnrollment(store, user, enrollmentId, now = new Date()) {
  const enrollment = store.enrollments.find(({ id }) => id === enrollmentId);
  if (!enrollment || !canReadHistoricalEnrollment(store, user, enrollment)) return null;
  const event = getEvent(store, enrollment);
  if (!event || (!event.deletedAt && event.state !== 'CANCELLED')) return null;
  const tab = ENROLLMENT_CANCELLED.has(enrollment.status) ? 'cancelled' : tabFor(enrollment, event, now) ?? 'past';
  const detail = serializeEnrollment(store, enrollment, event, tab, now, true);
  if (event.deletedAt && enrollment.userId !== user.id) {
    detail.event = {
      ...detail.event,
      location: event.completedSnapshot?.location ?? event.location,
      state: event.state,
      cancelledAt: event.cancelledAt,
      cancellationReason: event.cancellationReason,
    };
    detail.answers = enrollment.answers.map(({ question, answer }) => ({ question, answer }));
  }
  return detail;
}

export const MAX_PAGE_SIZE = PAGE_SIZE;
