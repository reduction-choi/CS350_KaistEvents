import { useMemo } from 'react';
import { findScheduleConflicts, type ScheduleEvent } from '../lib/schedule';
import { formatKst, formatKstRange } from '../lib/format';

/** Text and timeline show the same time intervals; colour is never the sole indicator. */
export default function ScheduleTimeline({ events, focusId }: { events: ScheduleEvent[]; focusId?: string }) {
  const ordered = useMemo(() => events.filter((event) => {
    const start = Date.parse(event.startAt), end = Date.parse(event.endAt);
    return Number.isFinite(start) && Number.isFinite(end) && start < end;
  }).sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt) || a.id.localeCompare(b.id)), [events]);
  const conflicts = useMemo(() => findScheduleConflicts(ordered)
    .filter((pair) => !focusId || pair.first.id === focusId || pair.second.id === focusId), [ordered, focusId]);
  if (ordered.length === 0) return <p className="muted">No registered events to display.</p>;
  const first = Math.min(...ordered.map((event) => Date.parse(event.startAt)));
  const last = Math.max(...ordered.map((event) => Date.parse(event.endAt)));
  const percent = (time: number) => 100 * (time - first) / (last - first);
  const conflictsById = new Map<string, typeof conflicts>();
  for (const pair of conflicts) {
    for (const id of [pair.first.id, pair.second.id]) {
      const list = conflictsById.get(id) ?? [];
      list.push(pair);
      conflictsById.set(id, list);
    }
  }
  return (
    <div className="schedule-timeline">
      <p className="small"><strong>{conflicts.length ? `${conflicts.length} overlapping event pair(s)` : 'No schedule conflicts in this view'}</strong></p>
      <div className="schedule-axis small muted"><span>{formatKst(new Date(first).toISOString())}</span><span>{formatKst(new Date(last).toISOString())}</span></div>
      <ul className="schedule-rows">
        {ordered.map((event) => {
          const overlaps = conflictsById.get(event.id) ?? [];
          const start = Date.parse(event.startAt), end = Date.parse(event.endAt);
          const width = percent(end) - percent(start);
          return <li key={event.id} className="schedule-row">
            <strong>{event.title}{event.id === focusId ? ' (new event)' : ''}</strong>
            <span className="small">{formatKstRange(event.startAt, event.endAt)}{overlaps.length > 0 ? ' · Conflict' : ''}</span>
            <div className="schedule-track" aria-hidden="true">
              <span className={`schedule-bar${event.id === focusId ? ' schedule-bar-new' : ''}`} style={{ left: `${percent(start)}%`, width: `${width}%` }}>
                {overlaps.map((pair) => <span key={`${pair.first.id}-${pair.second.id}`} className="schedule-overlap" style={{ left: `${100 * (pair.start - start) / (end - start)}%`, width: `${100 * (pair.end - pair.start) / (end - start)}%` }} />)}
              </span>
            </div>
          </li>;
        })}
      </ul>
      {conflicts.length > 0 && <details open={Boolean(focusId)} className="schedule-conflicts">
        <summary>Overlapping time intervals ({conflicts.length})</summary>
        <ul>{conflicts.map((pair) => <li key={`${pair.first.id}-${pair.second.id}`}>
          <strong>{pair.first.title} / {pair.second.title}</strong> — {formatKstRange(new Date(pair.start).toISOString(), new Date(pair.end).toISOString())}
          {' '}({Number(((pair.end - pair.start) / 60000).toFixed(2))} min)
        </li>)}</ul>
      </details>}
    </div>
  );
}
