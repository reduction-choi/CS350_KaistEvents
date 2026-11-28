import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../src/index.js';
import {
  addEnrollment,
  addOrganizerAssignment,
  assertStoreConstraints,
  createSampleStore,
  updateCompletedSnapshots,
} from '../src/myEventsStore.js';
import {
  cancellationDeadline,
  changeVisibility,
  getHistoricalEnrollment,
  getMyEventDetail,
  listMyEvents,
} from '../src/myEventsService.js';

const NOW = new Date('2026-01-10T12:00:00.000Z');

function makeStore() {
  return createSampleStore(NOW);
}

function eventById(store, id) {
  return store.events.find((event) => event.id === id);
}

function enrollmentById(store, id) {
  return store.enrollments.find((enrollment) => enrollment.id === id);
}

async function serve(options = {}) {
  const env = Object.prototype.hasOwnProperty.call(options, 'env') ? options.env : 'test';
  const store = options.store ?? makeStore();
  const now = options.now ?? (() => NOW);
  const app = createApp({ env, store, now, scheduleSnapshots: false });
  const server = await new Promise((resolve) => {
    const listeningServer = app.listen(0, () => resolve(listeningServer));
  });
  const address = server.address();
  return {
    app,
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () => new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
      app.locals.closeSnapshotTimer();
    }),
  };
}

async function selectUser(baseUrl, userId) {
  const response = await fetch(`${baseUrl}/api/dev/identity`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ userId }),
  });
  if (!response.ok) throw new Error(`Dev identity selection failed: ${response.status}`);
  return response.json();
}

function authHeaders(token) {
  return { Authorization: `Bearer ${token}` };
}

test('tab classification follows server end time and stable sort keys', () => {
  const store = makeStore();
  eventById(store, 'event-progress').startAt = eventById(store, 'event-upcoming').startAt;
  const upcomingWithTie = listMyEvents(store, 'student', 'upcoming', 1, NOW).items;
  assert.deepEqual(
    upcomingWithTie.map(({ event }) => Date.parse(event.startAt)),
    [...upcomingWithTie.map(({ event }) => Date.parse(event.startAt))].sort((a, b) => a - b),
  );
  const tiedUpcoming = upcomingWithTie
    .map(({ enrollmentId }, index) => ({ enrollmentId, index }))
    .filter(({ enrollmentId }) => ['enrollment-progress', 'enrollment-upcoming'].includes(enrollmentId));
  assert.deepEqual(tiedUpcoming.map(({ enrollmentId }) => enrollmentId), ['enrollment-progress', 'enrollment-upcoming']);
  assert.ok(tiedUpcoming[0].index < tiedUpcoming[1].index);

  const oneMillisecondBefore = new Date(NOW.getTime() - 1);
  const exactNow = new Date(NOW);

  eventById(store, 'event-upcoming').endAt = oneMillisecondBefore.toISOString();
  eventById(store, 'event-progress').endAt = exactNow.toISOString();
  eventById(store, 'event-waitlist').endAt = new Date(NOW.getTime() + 1).toISOString();
  assert.ok(listMyEvents(store, 'student', 'past', 1, exactNow).items.some(({ enrollmentId }) => enrollmentId === 'enrollment-upcoming'));
  assert.ok(listMyEvents(store, 'student', 'past', 1, exactNow).items.some(({ enrollmentId }) => enrollmentId === 'enrollment-progress'));
  assert.ok(listMyEvents(store, 'student', 'upcoming', 1, exactNow).items.some(({ enrollmentId }) => enrollmentId === 'enrollment-wait-02'));

  const sharedPastEndAt = eventById(store, 'event-past-waitlist').completedSnapshot.endAt;
  eventById(store, 'event-past').endAt = sharedPastEndAt;
  eventById(store, 'event-past').completedSnapshot.endAt = sharedPastEndAt;
  eventById(store, 'event-past-waitlist').endAt = sharedPastEndAt;
  const past = listMyEvents(store, 'student', 'past', 1, exactNow).items;
  assert.deepEqual(
    past.map(({ event }) => Date.parse(event.endAt)),
    [...past.map(({ event }) => Date.parse(event.endAt))].sort((a, b) => b - a),
  );
  const equalEndIndexes = past
    .map(({ enrollmentId }, index) => ({ enrollmentId, index }))
    .filter(({ enrollmentId }) => ['enrollment-past', 'enrollment-past-waitlist'].includes(enrollmentId));
  assert.deepEqual(equalEndIndexes.map(({ enrollmentId }) => enrollmentId), ['enrollment-past', 'enrollment-past-waitlist']);
  assert.ok(equalEndIndexes[0].index < equalEndIndexes[1].index);

  enrollmentById(store, 'enrollment-student-cancelled').cancelledAt =
    enrollmentById(store, 'enrollment-event-cancelled').cancelledAt;
  const cancelled = listMyEvents(store, 'student', 'cancelled', 1, exactNow).items;
  const equalCancelIndexes = cancelled
    .map(({ enrollmentId }, index) => ({ enrollmentId, index }))
    .filter(({ enrollmentId }) => ['enrollment-event-cancelled', 'enrollment-student-cancelled'].includes(enrollmentId));
  assert.deepEqual(equalCancelIndexes.map(({ enrollmentId }) => enrollmentId), ['enrollment-event-cancelled', 'enrollment-student-cancelled']);
  assert.ok(equalCancelIndexes[0].index < equalCancelIndexes[1].index);
});

test('server pagination returns no more than 50 records', () => {
  const store = makeStore();
  for (let index = 0; index < 51; index += 1) {
    const id = `bulk-${String(index).padStart(3, '0')}`;
    store.events.push({
      id: `event-${id}`,
      organizationId: 'org-clubs',
      title: id,
      startAt: new Date(NOW.getTime() + (index + 1) * 60_000).toISOString(),
      endAt: new Date(NOW.getTime() + (index + 2) * 60_000).toISOString(),
      location: 'Online',
      state: 'PUBLISHED',
      cancelledAt: null,
      cancellationReason: null,
      deletedAt: null,
      completedSnapshot: null,
    });
    addEnrollment(store, {
      id,
      userId: 'student',
      eventId: `event-${id}`,
      status: 'REGISTERED',
      visibility: 'PRIVATE',
      enqueuedAt: null,
      registeredAt: NOW.toISOString(),
      promotedAt: null,
      cancelledAt: null,
      answers: [],
    });
  }
  assert.equal(listMyEvents(store, 'student', 'upcoming', 1, NOW).items.length, 50);
  assert.equal(listMyEvents(store, 'student', 'upcoming', 2, NOW).items.length, 4);
});

test('waitlist positions count suspended users and order equal enqueue times by id', () => {
  const store = makeStore();
  const ownerEntry = listMyEvents(store, 'student', 'upcoming', 1, NOW).items
    .find(({ enrollmentId }) => enrollmentId === 'enrollment-wait-02');
  assert.equal(ownerEntry.waitlistPosition, 2);
});

test('visibility can change just before endAt and is rejected exactly at endAt', () => {
  const store = makeStore();
  const event = eventById(store, 'event-upcoming');
  const justBefore = new Date(Date.parse(event.endAt) - 1);
  const changed = changeVisibility(store, 'student', 'enrollment-upcoming', 'PUBLIC', justBefore);
  assert.equal(changed.kind, 'updated');
  assert.equal(changed.detail.visibility, 'PUBLIC');
  assert.equal(getMyEventDetail(store, 'student', 'enrollment-upcoming', justBefore).visibility, 'PUBLIC');

  const atEnd = changeVisibility(store, 'student', 'enrollment-upcoming', 'PRIVATE', new Date(event.endAt));
  assert.equal(atEnd.kind, 'not-editable');
  assert.equal(enrollmentById(store, 'enrollment-upcoming').visibility, 'PUBLIC');
});

test('owner-only detail and visibility updates do not reveal another user record', async (t) => {
  const server = await serve();
  t.after(() => server.close());
  const { token } = await selectUser(server.baseUrl, 'student');

  const detail = await fetch(`${server.baseUrl}/api/my-events/enrollment-owned-by-other`, {
    headers: authHeaders(token),
  });
  assert.equal(detail.status, 404);
  assert.deepEqual(await detail.json(), { message: 'Record not found.' });

  const change = await fetch(`${server.baseUrl}/api/my-events/enrollment-owned-by-other/visibility`, {
    method: 'PATCH',
    headers: { ...authHeaders(token), 'Content-Type': 'application/json' },
    body: JSON.stringify({ visibility: 'PUBLIC' }),
  });
  assert.equal(change.status, 404);
  assert.equal(enrollmentById(server.app.locals.store, 'enrollment-owned-by-other').visibility, 'PRIVATE');

  for (const [userId, expectedId] of [
    ['admin', 'enrollment-admin'],
    ['organizer-clubs', 'enrollment-owned-by-other'],
  ]) {
    const identity = await selectUser(server.baseUrl, userId);
    const ownList = await fetch(`${server.baseUrl}/api/my-events?tab=upcoming`, {
      headers: authHeaders(identity.token),
    });
    const body = await ownList.json();
    assert.deepEqual(body.items.map(({ enrollmentId }) => enrollmentId), [expectedId]);
  }
});

test('historical access allows owner, admin, and only the active assigned organizer', () => {
  const store = makeStore();
  const enrollment = enrollmentById(store, 'enrollment-deleted-cancelled');
  const users = new Map(store.users.map((user) => [user.id, user]));

  assert.ok(getHistoricalEnrollment(store, users.get('student'), enrollment.id, NOW));
  assert.ok(getHistoricalEnrollment(store, users.get('admin'), enrollment.id, NOW));
  assert.ok(getHistoricalEnrollment(store, users.get('organizer-clubs'), enrollment.id, NOW));
  assert.equal(getHistoricalEnrollment(store, users.get('organizer-multiple'), enrollment.id, NOW), null);
  assert.equal(getHistoricalEnrollment(store, users.get('organizer-other'), enrollment.id, NOW), null);
  assert.equal(getHistoricalEnrollment(store, users.get('organizer-paused'), enrollment.id, NOW), null);

  users.get('admin').accountStatus = 'SUSPENDED';
  assert.equal(getHistoricalEnrollment(store, users.get('admin'), enrollment.id, NOW), null);
});

test('dev session enforces suspended account and current organizer assignment status on each request', async (t) => {
  const server = await serve();
  t.after(() => server.close());

  const suspendedIdentity = await fetch(`${server.baseUrl}/api/dev/identity`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ userId: 'suspended-student' }),
  });
  assert.equal(suspendedIdentity.status, 403);

  const { token } = await selectUser(server.baseUrl, 'organizer-clubs');
  const historyUrl = `${server.baseUrl}/api/history/enrollments/enrollment-deleted-cancelled`;
  assert.equal((await fetch(historyUrl, { headers: authHeaders(token) })).status, 200);
  server.app.locals.store.organizerAssignments.find(({ userId }) => userId === 'organizer-clubs').status = 'SUSPENDED';
  const revoked = await fetch(historyUrl, { headers: authHeaders(token) });
  assert.equal(revoked.status, 404);

  server.app.locals.store.users.find(({ id }) => id === 'organizer-clubs').accountStatus = 'SUSPENDED';
  const suspended = await fetch(`${server.baseUrl}/api/my-events`, { headers: authHeaders(token) });
  assert.equal(suspended.status, 403);
});

test('deleted owner detail is a minimal tombstone and keeps the owner enrollment result', () => {
  const store = makeStore();
  const detail = getMyEventDetail(store, 'student', 'enrollment-deleted-completed', NOW);
  assert.equal(detail.status, 'REGISTERED');
  assert.deepEqual(Object.keys(detail.event).sort(), ['deleted', 'endAt', 'organizationName', 'startAt', 'title']);
  assert.equal(detail.event.deleted, true);
  assert.equal(Object.hasOwn(detail, 'answers'), false);
  assert.equal(Object.hasOwn(detail.event, 'location'), false);
});

test('deleted owner API response contains only tombstone event fields and own enrollment result', async (t) => {
  const server = await serve();
  t.after(() => server.close());
  const { token } = await selectUser(server.baseUrl, 'student');
  const response = await fetch(`${server.baseUrl}/api/my-events/enrollment-deleted-completed`, {
    headers: authHeaders(token),
  });
  assert.equal(response.status, 200);
  const detail = await response.json();
  assert.equal(detail.status, 'REGISTERED');
  assert.deepEqual(Object.keys(detail.event).sort(), ['deleted', 'endAt', 'organizationName', 'startAt', 'title']);
  assert.equal(Object.hasOwn(detail, 'answers'), false);
  assert.equal(response.headers.get('cache-control'), 'no-store, private');
});

test('deleted future events are not placed in Upcoming', () => {
  const store = makeStore();
  const event = eventById(store, 'event-upcoming');
  event.deletedAt = NOW.toISOString();
  assert.equal(listMyEvents(store, 'student', 'upcoming', 1, NOW).items
    .some(({ enrollmentId }) => enrollmentId === 'enrollment-upcoming'), false);
});

test('deleted completed and cancelled records keep their tabs and original completed snapshot', () => {
  const store = makeStore();
  const pastBefore = listMyEvents(store, 'student', 'past', 1, NOW).items
    .find(({ enrollmentId }) => enrollmentId === 'enrollment-deleted-completed');
  const cancelledBefore = listMyEvents(store, 'student', 'cancelled', 1, NOW).items
    .find(({ enrollmentId }) => enrollmentId === 'enrollment-deleted-cancelled');
  const deletedCompleted = eventById(store, 'event-deleted-completed');
  const originalSnapshot = { ...deletedCompleted.completedSnapshot };
  deletedCompleted.title = 'Changed after completion';
  deletedCompleted.endAt = new Date(NOW.getTime() + 10 * 86_400_000).toISOString();
  deletedCompleted.location = 'Changed location';
  eventById(store, 'event-cancelled').endAt = new Date(NOW.getTime() - 1).toISOString();

  assert.equal(updateCompletedSnapshots(store, NOW), 0);
  assert.deepEqual(deletedCompleted.completedSnapshot, originalSnapshot);
  assert.equal(eventById(store, 'event-cancelled').state, 'CANCELLED');
  const pastAfter = listMyEvents(store, 'student', 'past', 1, NOW).items
    .find(({ enrollmentId }) => enrollmentId === pastBefore.enrollmentId);
  assert.ok(pastAfter);
  assert.ok(listMyEvents(store, 'student', 'cancelled', 1, NOW).items.some(({ enrollmentId }) => enrollmentId === cancelledBefore.enrollmentId));
  assert.equal(pastBefore.event.title, originalSnapshot.title);
  assert.equal(pastAfter.event.endAt, originalSnapshot.endAt);
});

test('snapshot creation is idempotent and preserves the first completed values', () => {
  const store = makeStore();
  const event = eventById(store, 'event-upcoming');
  event.endAt = new Date(NOW.getTime()).toISOString();
  const organization = store.organizations.find(({ id }) => id === event.organizationId);
  const firstTitle = event.title;

  assert.equal(updateCompletedSnapshots(store, NOW), 1);
  const snapshot = { ...event.completedSnapshot };
  assert.equal(event.state, 'COMPLETED');
  event.title = 'Updated after completion';
  event.endAt = new Date(NOW.getTime() + 10 * 86_400_000).toISOString();
  organization.name = 'Renamed organization';
  assert.equal(updateCompletedSnapshots(store, NOW), 0);
  assert.deepEqual(event.completedSnapshot, snapshot);
  assert.equal(snapshot.title, firstTitle);
  assert.equal(listMyEvents(store, 'student', 'past', 1, NOW).items
    .find(({ enrollmentId }) => enrollmentId === 'enrollment-upcoming').event.endAt, snapshot.endAt);
});

test('app startup creates missing completed snapshots and schedules a refresh interval', (t) => {
  const store = makeStore();
  const completed = eventById(store, 'event-upcoming');
  completed.endAt = NOW.toISOString();
  const app = createApp({ store, now: () => NOW, env: 'test' });
  t.after(() => app.locals.closeSnapshotTimer());
  assert.equal(completed.state, 'COMPLETED');
  assert.ok(completed.completedSnapshot);
  assert.ok(app.locals.snapshotTimer);
});

test('KST cancellation deadline uses the event start date and changes with a new start date', () => {
  assert.equal(cancellationDeadline('2026-01-01T15:00:00.000Z'), '2026-01-01T15:00:00.000Z');
  const store = makeStore();
  const enrollment = getMyEventDetail(store, 'student', 'enrollment-upcoming', NOW);
  const event = eventById(store, 'event-upcoming');
  event.startAt = '2026-01-01T15:00:00.000Z';
  const firstDeadline = getMyEventDetail(store, 'student', 'enrollment-upcoming', NOW).cancellationDeadline;
  event.startAt = '2026-01-02T15:00:00.000Z';
  const updatedDeadline = getMyEventDetail(store, 'student', 'enrollment-upcoming', NOW).cancellationDeadline;
  assert.equal(firstDeadline, '2026-01-01T15:00:00.000Z');
  assert.equal(updatedDeadline, '2026-01-02T15:00:00.000Z');
  assert.notEqual(enrollment.cancellationDeadline, updatedDeadline);
});

test('production ignores dev identity headers, cookies, bearer tokens, and switch endpoint', async (t) => {
  const server = await serve({ env: undefined });
  t.after(() => server.close());
  const headers = {
    'X-Dev-User': 'student',
    Cookie: 'dev_user=student',
    Authorization: 'Bearer 00000000-0000-0000-0000-000000000000',
  };
  const response = await fetch(`${server.baseUrl}/api/my-events`, { headers });
  assert.equal(response.status, 401);
  assert.equal(response.headers.get('cache-control'), 'no-store, private');

  const switchResponse = await fetch(`${server.baseUrl}/api/dev/identity`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ userId: 'student' }),
  });
  assert.equal(switchResponse.status, 404);
  assert.equal((await fetch(`${server.baseUrl}/api/dev/users`)).status, 404);
});

test('store constraints prevent active duplicate enrollments and duplicate organization assignments', () => {
  const store = makeStore();
  const duplicateEnrollment = {
    ...enrollmentById(store, 'enrollment-upcoming'),
    id: 'another-active-enrollment',
  };
  assert.throws(() => addEnrollment(store, duplicateEnrollment), /one active enrollment/);
  assert.throws(() => addOrganizerAssignment(store, {
    userId: 'organizer-multiple',
    organizationId: 'org-clubs',
    status: 'ACTIVE',
  }), /at most one organizer/);
  assert.doesNotThrow(() => addEnrollment(store, {
    ...duplicateEnrollment,
    id: 'old-cancelled-enrollment',
    status: 'STUDENT_CANCELLED',
    cancelledAt: NOW.toISOString(),
  }));
  assert.doesNotThrow(() => assertStoreConstraints(store));
});

test('API validates tab and visibility inputs and returns no-store for private data', async (t) => {
  const server = await serve();
  t.after(() => server.close());
  const { token } = await selectUser(server.baseUrl, 'student');

  const badTab = await fetch(`${server.baseUrl}/api/my-events?tab=all`, { headers: authHeaders(token) });
  assert.equal(badTab.status, 400);
  const privateData = await fetch(`${server.baseUrl}/api/my-events?tab=upcoming`, { headers: authHeaders(token) });
  assert.equal(privateData.status, 200);
  assert.equal(privateData.headers.get('cache-control'), 'no-store, private');
  const invalidVisibility = await fetch(`${server.baseUrl}/api/my-events/enrollment-upcoming/visibility`, {
    method: 'PATCH',
    headers: { ...authHeaders(token), 'Content-Type': 'application/json' },
    body: JSON.stringify({ visibility: '<script>alert(1)</script>' }),
  });
  assert.equal(invalidVisibility.status, 400);
  assert.equal(enrollmentById(server.app.locals.store, 'enrollment-upcoming').visibility, 'PRIVATE');
});
