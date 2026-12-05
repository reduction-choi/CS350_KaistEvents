export interface ScheduleEvent {
  id: string;
  title: string;
  startAt: string;
  endAt: string;
}

export interface ScheduleConflict {
  first: ScheduleEvent;
  second: ScheduleEvent;
  start: number;
  end: number;
}

/** Sweep line: O(n log n + k), where k is the number of reported overlaps. */
export function findScheduleConflicts(events: readonly ScheduleEvent[]): ScheduleConflict[] {
  const endpoints = events.flatMap((event) => {
    const start = Date.parse(event.startAt);
    const end = Date.parse(event.endAt);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end) return [];
    return [{ time: start, kind: 1, event }, { time: end, kind: 0, event }];
  });
  // END (0) before START (1): touching endpoints do not overlap (REQ-REG-07).
  endpoints.sort((a, b) => a.time - b.time || a.kind - b.kind || a.event.id.localeCompare(b.event.id));
  const active = new Map<string, ScheduleEvent>();
  const conflicts: ScheduleConflict[] = [];
  for (const point of endpoints) {
    if (point.kind === 0) {
      active.delete(point.event.id);
    } else {
      for (const other of active.values()) {
        conflicts.push({ first: other, second: point.event, start: point.time,
          end: Math.min(Date.parse(other.endAt), Date.parse(point.event.endAt)) });
      }
      active.set(point.event.id, point.event);
    }
  }
  return conflicts;
}
