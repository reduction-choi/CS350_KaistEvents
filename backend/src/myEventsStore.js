const ACTIVE_ENROLLMENT_STATUSES = new Set(['REGISTERED', 'WAITLISTED']);
const ENROLLMENT_STATUSES = new Set([
  ...ACTIVE_ENROLLMENT_STATUSES,
  'STUDENT_CANCELLED',
  'EVENT_CANCELLED',
]);
const VISIBILITIES = new Set(['PRIVATE', 'PUBLIC']);

const iso = (value) => new Date(value).toISOString();
const atOffset = (now, milliseconds) => iso(now.getTime() + milliseconds);
const hour = 60 * 60 * 1000;
const day = 24 * hour;

function makeSnapshot(event, organization) {
  return {
    title: event.title,
    organizationName: organization.name,
    startAt: event.startAt,
    endAt: event.endAt,
    location: event.location,
  };
}

export function createSampleStore(now = new Date()) {
  const organizations = [
    { id: 'org-clubs', name: '동아리연합회 / Clubs Council' },
    { id: 'org-cs', name: '전산학부 / School of Computing' },
    { id: 'org-sports', name: '스포츠위원회 / Sports Committee' },
    { id: 'org-library', name: '학술문화원 / Academic Culture Center' },
    { id: 'org-music', name: '음악동아리연합 / Music Clubs Council' },
  ];
  const users = [
    { id: 'student', name: '김민서', email: 'minseo@kaist.ac.kr', role: 'STUDENT', accountStatus: 'ACTIVE' },
    { id: 'organizer-clubs', name: '이주최', email: 'clubs@kaist.ac.kr', role: 'STUDENT', accountStatus: 'ACTIVE' },
    { id: 'organizer-multiple', name: '박담당', email: 'organizer@kaist.ac.kr', role: 'STUDENT', accountStatus: 'ACTIVE' },
    { id: 'organizer-other', name: '최다른', email: 'other@kaist.ac.kr', role: 'STUDENT', accountStatus: 'ACTIVE' },
    { id: 'organizer-paused', name: '윤배정', email: 'paused@kaist.ac.kr', role: 'STUDENT', accountStatus: 'ACTIVE' },
    { id: 'suspended-student', name: '정정지', email: 'suspended@kaist.ac.kr', role: 'STUDENT', accountStatus: 'SUSPENDED' },
    { id: 'admin', name: '관리자', email: 'admin@kaist.ac.kr', role: 'ADMIN', accountStatus: 'ACTIVE' },
  ];
  const organizerAssignments = [
    { userId: 'organizer-clubs', organizationId: 'org-clubs', status: 'ACTIVE' },
    { userId: 'organizer-multiple', organizationId: 'org-cs', status: 'ACTIVE' },
    { userId: 'organizer-multiple', organizationId: 'org-sports', status: 'ACTIVE' },
    { userId: 'organizer-other', organizationId: 'org-library', status: 'ACTIVE' },
    { userId: 'organizer-paused', organizationId: 'org-music', status: 'SUSPENDED' },
  ];
  const organizationById = new Map(organizations.map((organization) => [organization.id, organization]));
  const events = [
    {
      id: 'event-upcoming',
      organizationId: 'org-clubs',
      title: '동아리 연합 박람회',
      startAt: atOffset(now, 5 * day),
      endAt: atOffset(now, 5 * day + 2 * hour),
      location: '창의학습관 / Creative Learning Building',
      state: 'PUBLISHED',
      cancelledAt: null,
      cancellationReason: null,
      deletedAt: null,
      completedSnapshot: null,
    },
    {
      id: 'event-progress',
      organizationId: 'org-cs',
      title: '진행 중인 AI 세미나',
      startAt: atOffset(now, -hour),
      endAt: atOffset(now, hour),
      location: 'E3-1 1501호',
      state: 'PUBLISHED',
      cancelledAt: null,
      cancellationReason: null,
      deletedAt: null,
      completedSnapshot: null,
    },
    {
      id: 'event-waitlist',
      organizationId: 'org-clubs',
      title: '대기자 순번 예시',
      startAt: atOffset(now, 10 * day),
      endAt: atOffset(now, 10 * day + hour),
      location: '온라인 https://example.test/event',
      state: 'REGISTRATION_CLOSED',
      cancelledAt: null,
      cancellationReason: null,
      deletedAt: null,
      completedSnapshot: null,
    },
    {
      id: 'event-past',
      organizationId: 'org-cs',
      title: '완료된 전산학부 세미나',
      startAt: atOffset(now, -3 * day),
      endAt: atOffset(now, -2 * day),
      location: 'E3-1 1501호',
      state: 'COMPLETED',
      cancelledAt: null,
      cancellationReason: null,
      deletedAt: null,
      completedSnapshot: null,
    },
    {
      id: 'event-past-waitlist',
      organizationId: 'org-clubs',
      title: '완료된 대기자 이벤트',
      startAt: atOffset(now, -2 * day),
      endAt: atOffset(now, -day),
      location: '태울관',
      state: 'COMPLETED',
      cancelledAt: null,
      cancellationReason: null,
      deletedAt: null,
      completedSnapshot: null,
    },
    {
      id: 'event-cancelled',
      organizationId: 'org-clubs',
      title: '기상 악화로 취소된 행사',
      startAt: atOffset(now, -5 * day),
      endAt: atOffset(now, -4 * day),
      location: '대운동장',
      state: 'CANCELLED',
      cancelledAt: atOffset(now, -4 * day),
      cancellationReason: '기상 악화 / Severe weather',
      deletedAt: null,
      completedSnapshot: null,
    },
    {
      id: 'event-student-cancelled',
      organizationId: 'org-sports',
      title: '참여 취소 이력',
      startAt: atOffset(now, 2 * day),
      endAt: atOffset(now, 2 * day + hour),
      location: '온라인',
      state: 'PUBLISHED',
      cancelledAt: null,
      cancellationReason: null,
      deletedAt: null,
      completedSnapshot: null,
    },
    {
      id: 'event-deleted-completed',
      organizationId: 'org-cs',
      title: '삭제된 과거 행사',
      startAt: atOffset(now, -9 * day),
      endAt: atOffset(now, -8 * day),
      location: '삭제 전 장소',
      state: 'COMPLETED',
      cancelledAt: null,
      cancellationReason: null,
      deletedAt: atOffset(now, -2 * day),
      completedSnapshot: null,
    },
    {
      id: 'event-deleted-cancelled',
      organizationId: 'org-clubs',
      title: '삭제된 취소 행사',
      startAt: atOffset(now, -7 * day),
      endAt: atOffset(now, -6 * day),
      location: '삭제 전 상세 장소',
      state: 'CANCELLED',
      cancelledAt: atOffset(now, -6 * day),
      cancellationReason: '주최 단체 사정 / Organizer circumstances',
      deletedAt: atOffset(now, -day),
      completedSnapshot: null,
    },
  ];
  const enrollments = [];
  const addSeedEnrollment = (entry) => enrollments.push(entry);
  const baseAnswer = [{ question: '어떤 세션에 관심이 있나요?', answer: '로보틱스 세션' }];

  addSeedEnrollment({
    id: 'enrollment-upcoming',
    userId: 'student',
    eventId: 'event-upcoming',
    status: 'REGISTERED',
    visibility: 'PRIVATE',
    enqueuedAt: null,
    registeredAt: atOffset(now, -2 * day),
    promotedAt: null,
    cancelledAt: null,
    answers: baseAnswer,
  });
  addSeedEnrollment({
    id: 'enrollment-progress',
    userId: 'student',
    eventId: 'event-progress',
    status: 'REGISTERED',
    visibility: 'PUBLIC',
    enqueuedAt: null,
    registeredAt: atOffset(now, -day),
    promotedAt: null,
    cancelledAt: null,
    answers: [],
  });
  addSeedEnrollment({
    id: 'enrollment-wait-02',
    userId: 'student',
    eventId: 'event-waitlist',
    status: 'WAITLISTED',
    visibility: 'PRIVATE',
    enqueuedAt: atOffset(now, -hour),
    registeredAt: null,
    promotedAt: null,
    cancelledAt: null,
    answers: [],
  });
  addSeedEnrollment({
    id: 'enrollment-wait-01',
    userId: 'suspended-student',
    eventId: 'event-waitlist',
    status: 'WAITLISTED',
    visibility: 'PUBLIC',
    enqueuedAt: atOffset(now, -hour),
    registeredAt: null,
    promotedAt: null,
    cancelledAt: null,
    answers: [],
  });
  addSeedEnrollment({
    id: 'enrollment-past',
    userId: 'student',
    eventId: 'event-past',
    status: 'REGISTERED',
    visibility: 'PRIVATE',
    enqueuedAt: null,
    registeredAt: atOffset(now, -4 * day),
    promotedAt: null,
    cancelledAt: null,
    answers: baseAnswer,
  });
  addSeedEnrollment({
    id: 'enrollment-past-waitlist',
    userId: 'student',
    eventId: 'event-past-waitlist',
    status: 'WAITLISTED',
    visibility: 'PUBLIC',
    enqueuedAt: atOffset(now, -3 * day),
    registeredAt: null,
    promotedAt: null,
    cancelledAt: null,
    answers: [],
  });
  addSeedEnrollment({
    id: 'enrollment-event-cancelled',
    userId: 'student',
    eventId: 'event-cancelled',
    status: 'EVENT_CANCELLED',
    visibility: 'PRIVATE',
    enqueuedAt: null,
    registeredAt: atOffset(now, -6 * day),
    promotedAt: null,
    cancelledAt: atOffset(now, -4 * day),
    answers: baseAnswer,
  });
  addSeedEnrollment({
    id: 'enrollment-student-cancelled',
    userId: 'student',
    eventId: 'event-student-cancelled',
    status: 'STUDENT_CANCELLED',
    visibility: 'PUBLIC',
    enqueuedAt: null,
    registeredAt: atOffset(now, -2 * day),
    promotedAt: null,
    cancelledAt: atOffset(now, -day),
    answers: [],
  });
  addSeedEnrollment({
    id: 'enrollment-deleted-completed',
    userId: 'student',
    eventId: 'event-deleted-completed',
    status: 'REGISTERED',
    visibility: 'PRIVATE',
    enqueuedAt: null,
    registeredAt: atOffset(now, -10 * day),
    promotedAt: null,
    cancelledAt: null,
    answers: baseAnswer,
  });
  addSeedEnrollment({
    id: 'enrollment-deleted-cancelled',
    userId: 'student',
    eventId: 'event-deleted-cancelled',
    status: 'EVENT_CANCELLED',
    visibility: 'PRIVATE',
    enqueuedAt: null,
    registeredAt: atOffset(now, -8 * day),
    promotedAt: null,
    cancelledAt: atOffset(now, -6 * day),
    answers: [],
  });
  addSeedEnrollment({
    id: 'enrollment-owned-by-other',
    userId: 'organizer-clubs',
    eventId: 'event-upcoming',
    status: 'REGISTERED',
    visibility: 'PRIVATE',
    enqueuedAt: null,
    registeredAt: atOffset(now, -day),
    promotedAt: null,
    cancelledAt: null,
    answers: [],
  });
  addSeedEnrollment({
    id: 'enrollment-admin',
    userId: 'admin',
    eventId: 'event-progress',
    status: 'REGISTERED',
    visibility: 'PRIVATE',
    enqueuedAt: null,
    registeredAt: atOffset(now, -day),
    promotedAt: null,
    cancelledAt: null,
    answers: [],
  });

  for (const event of events) {
    if (event.state === 'COMPLETED') {
      event.completedSnapshot = makeSnapshot(event, organizationById.get(event.organizationId));
    }
  }

  const store = { users, organizations, organizerAssignments, events, enrollments };
  assertStoreConstraints(store);
  return store;
}

export function assertStoreConstraints(store) {
  const organizationIds = new Set(store.organizations.map(({ id }) => id));
  const userIds = new Set(store.users.map(({ id }) => id));
  const eventIds = new Set(store.events.map(({ id }) => id));
  const assignedOrganizations = new Set();
  for (const assignment of store.organizerAssignments) {
    if (!userIds.has(assignment.userId) || !organizationIds.has(assignment.organizationId)) {
      throw new Error('Organizer assignment references an unknown user or organization');
    }
    if (assignedOrganizations.has(assignment.organizationId)) {
      throw new Error('An organization can have at most one organizer assignment');
    }
    assignedOrganizations.add(assignment.organizationId);
  }

  const activePairs = new Set();
  for (const enrollment of store.enrollments) {
    if (!userIds.has(enrollment.userId) || !eventIds.has(enrollment.eventId)) {
      throw new Error('Enrollment references an unknown user or event');
    }
    if (!ENROLLMENT_STATUSES.has(enrollment.status) || !VISIBILITIES.has(enrollment.visibility)) {
      throw new Error('Enrollment status or visibility is invalid');
    }
    if (ACTIVE_ENROLLMENT_STATUSES.has(enrollment.status)) {
      const pair = `${enrollment.userId}\u0000${enrollment.eventId}`;
      if (activePairs.has(pair)) throw new Error('A user can have only one active enrollment per event');
      activePairs.add(pair);
    }
  }
}

export function updateCompletedSnapshots(store, now = new Date()) {
  let updated = 0;
  for (const event of store.events) {
    if (event.state === 'CANCELLED' || Date.parse(event.endAt) > now.getTime()) continue;
    if (event.deletedAt && event.state !== 'COMPLETED') continue;
    if (!event.deletedAt && event.state !== 'COMPLETED') event.state = 'COMPLETED';
    if (event.completedSnapshot) continue;
    const organization = store.organizations.find(({ id }) => id === event.organizationId);
    if (!organization) throw new Error('Event references an unknown organization');
    event.completedSnapshot = makeSnapshot(event, organization);
    updated += 1;
  }
  return updated;
}

export function addEnrollment(store, enrollment) {
  store.enrollments.push(enrollment);
  try {
    assertStoreConstraints(store);
  } catch (error) {
    store.enrollments.pop();
    throw error;
  }
}

export function addOrganizerAssignment(store, assignment) {
  store.organizerAssignments.push(assignment);
  try {
    assertStoreConstraints(store);
  } catch (error) {
    store.organizerAssignments.pop();
    throw error;
  }
}

export function isActiveEnrollment(status) {
  return ACTIVE_ENROLLMENT_STATUSES.has(status);
}
