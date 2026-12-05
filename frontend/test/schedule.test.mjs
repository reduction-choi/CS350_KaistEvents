import test from 'node:test';
import assert from 'node:assert/strict';
import { findScheduleConflicts } from '../.schedule-test/schedule.js';
const event = (id, start, end) => ({ id, title: id, startAt: new Date(start * 60000).toISOString(), endAt: new Date(end * 60000).toISOString() });
const key = (a, b) => [a.id, b.id].sort().join(':');

test('touching endpoints, nested intervals, identical start and invalid data', () => {
  const events = [event('a', 0, 60), event('b', 60, 80), event('c', 30, 45), event('d', 0, 20), event('bad', 10, 10)];
  const pairs = findScheduleConflicts(events);
  assert.deepEqual(pairs.map((p) => key(p.first, p.second)).sort(), ['a:c', 'a:d']);
  assert.equal(pairs.find((p) => p.second.id === 'c').end - pairs.find((p) => p.second.id === 'c').start, 15 * 60000);
});
test('sweep line agrees with brute force across deterministic fixtures', () => {
  let seed = 31;
  const random = (n) => ((seed = (seed * 1664525 + 1013904223) >>> 0) % n);
  for (let trial = 0; trial < 100; trial++) {
    const events = Array.from({ length: 50 }, (_, i) => { const s = random(200); return event(String(i), s, s + 1 + random(40)); });
    const expected = [];
    for (let i = 0; i < events.length; i++) for (let j = i + 1; j < events.length; j++) {
      const a = events[i], b = events[j];
      if (Date.parse(a.startAt) < Date.parse(b.endAt) && Date.parse(b.startAt) < Date.parse(a.endAt)) expected.push(key(a,b));
    }
    const actual = findScheduleConflicts(events);
    assert.deepEqual(actual.map((p) => key(p.first, p.second)).sort(), expected.sort());
    assert.ok(actual.every((p) => p.start < p.end));
  }
});
test('empty and multiple-day schedule', () => {
  assert.deepEqual(findScheduleConflicts([]), []);
  const pairs = findScheduleConflicts([event('a', 0, 3000), event('b', 1500, 2000)]);
  assert.equal(pairs.length, 1);
  assert.equal((pairs[0].end - pairs[0].start) / 60000, 500);
});
