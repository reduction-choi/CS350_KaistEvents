import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import Layout from '../components/Layout';
import ScheduleTimeline from '../components/ScheduleTimeline';
import { ConfirmDialog } from '../components/ui';
import { myEventsService } from '../services/myEventsService';
import type { EnrollmentVisibility, MyEventsPage as MyEventsResult, MyEventsTab, MyEventItem } from '../types';

const TABS: Array<{ id: MyEventsTab; label: string }> = [
  { id: 'upcoming', label: 'Upcoming' },
  { id: 'past', label: 'Past' },
  { id: 'cancelled', label: 'Cancelled' },
];

function formatKst(value: string | null | undefined) {
  if (!value) return '—';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '—';
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((entry) => entry.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')} ${part('hour')}:${part('minute')} KST`;
}

function enrollmentLabel(item: MyEventItem, tab: MyEventsTab) {
  if (tab === 'past') {
    return item.status === 'REGISTERED' ? 'Registered at completion' : 'Not promoted from waitlist';
  }
  if (item.status === 'WAITLISTED') return 'Waitlisted';
  if (item.status === 'STUDENT_CANCELLED') return 'You cancelled';
  if (item.status === 'EVENT_CANCELLED') return 'Event cancelled';
  return 'Registered';
}

function VisibilityLabel({ value }: { value: EnrollmentVisibility }) {
  return <>{value === 'PUBLIC' ? 'Public to friends' : 'Private'}</>;
}

function EventSummary({ item, tab }: { item: MyEventItem; tab: MyEventsTab }) {
  return (
    <article className="card my-event-card">
      <div className="my-event-heading">
        <div>
          <p className="organizer">{item.event.organizationName}</p>
          <h3><Link to={`/my-events/${encodeURIComponent(item.enrollmentId)}`}>{item.event.title}</Link></h3>
        </div>
        <span className="status-badge">{enrollmentLabel(item, tab)}</span>
      </div>
      {item.event.deleted && <p className="notice" role="status">This event has been deleted.</p>}
      {!item.event.deleted && (item.status === 'EVENT_CANCELLED' || item.event.state === 'CANCELLED') && (
        <p className="notice" role="status">This event was cancelled.</p>
      )}
      <dl className="my-event-meta">
        <div><dt>Starts</dt><dd>{formatKst(item.event.startAt)}</dd></div>
        <div><dt>Ends</dt><dd>{formatKst(item.event.endAt)}</dd></div>
        {item.event.location && <div><dt>Location</dt><dd>{item.event.location}</dd></div>}
        <div><dt>Application status</dt><dd>{enrollmentLabel(item, tab)}</dd></div>
        <div><dt>Visibility</dt><dd><VisibilityLabel value={item.visibility} /></dd></div>
        {tab === 'upcoming' && item.status === 'WAITLISTED' && item.waitlistPosition !== null && (
          <div><dt>Waitlist position</dt><dd>{item.waitlistPosition}</dd></div>
        )}
        {tab === 'cancelled' && (
          <>
            <div><dt>Cancelled at</dt><dd>{formatKst(item.cancelledAt)}</dd></div>
            {item.cancellation?.eventReason && <div><dt>Event cancellation reason</dt><dd>{item.cancellation.eventReason}</dd></div>}
          </>
        )}
      </dl>
      {tab === 'upcoming' && (
        <p className="small my-event-actions">
          {item.eventId && <Link to={`/events/${item.eventId}`}>View event</Link>}
          {' · '}
          <Link to={`/my-events/${encodeURIComponent(item.enrollmentId)}`}>Change visibility</Link>
          {' · '}
          {item.canCancel
            ? <Link to={`/my-events/${encodeURIComponent(item.enrollmentId)}`}>Cancel</Link>
            : <span className="muted">Cancellation closed (00:00 KST on the event date)</span>}
        </p>
      )}
    </article>
  );
}

function MyEventsList() {
  const [tab, setTab] = useState<MyEventsTab>('upcoming');
  const [showSchedule, setShowSchedule] = useState(false);
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<MyEventsResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const tabButtons = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    myEventsService.list(tab, page)
      .then((response) => {
        if (active) setResult(response);
      })
      .catch((err: unknown) => {
        if (active) setError(err instanceof Error ? err.message : 'Your events could not be loaded.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [tab, page, reload]);

  const selectTab = (nextTab: MyEventsTab) => {
    setTab(nextTab);
    setPage(1);
  };

  return (
    <Layout>
      <div className="my-events">
        <h1>My Events</h1>
        <p className="muted">Your event application history. Public means visible to friends, not to the internet.</p>
        <div className="tabs" role="tablist" aria-label="My event categories">
          {TABS.map((entry) => (
            <button
              key={entry.id}
              ref={(element) => { tabButtons.current[TABS.indexOf(entry)] = element; }}
              id={`tab-${entry.id}`}
              className={`tab-button${tab === entry.id ? ' active' : ''}`}
              type="button"
              role="tab"
              tabIndex={tab === entry.id ? 0 : -1}
              aria-selected={tab === entry.id}
              aria-controls="my-events-panel"
              onClick={() => selectTab(entry.id)}
              onKeyDown={(event: KeyboardEvent<HTMLButtonElement>) => {
                let nextIndex = TABS.indexOf(entry);
                if (event.key === 'ArrowRight') nextIndex = (nextIndex + 1) % TABS.length;
                else if (event.key === 'ArrowLeft') nextIndex = (nextIndex + TABS.length - 1) % TABS.length;
                else if (event.key === 'Home') nextIndex = 0;
                else if (event.key === 'End') nextIndex = TABS.length - 1;
                else return;
                event.preventDefault();
                selectTab(TABS[nextIndex].id);
                tabButtons.current[nextIndex]?.focus();
              }}
            >
              {entry.label}
            </button>
          ))}
        </div>
        <section id="my-events-panel" role="tabpanel" aria-labelledby={`tab-${tab}`} aria-live="polite">
          {loading && <p className="muted" role="status">Loading your events…</p>}
          {!loading && error && (
            <div className="error-panel" role="alert">
              <p>{error}</p>
              <button className="btn ghost" type="button" onClick={() => setReload((count) => count + 1)}>Retry</button>
            </div>
          )}
          {!loading && !error && result && result.items.length === 0 && (
            <p className="empty-state">You have no events in this section.</p>
          )}
          {!loading && !error && result && result.items.length > 0 && (
            <>
              {tab === 'upcoming' && (
                <section className="card schedule-panel">
                  <button type="button" className="btn ghost" aria-expanded={showSchedule} aria-controls="my-schedule-view" onClick={() => setShowSchedule((value) => !value)}>
                    {showSchedule ? 'Hide schedule timeline' : 'Show schedule timeline'}
                  </button>
                  <div id="my-schedule-view" hidden={!showSchedule}>
                    {showSchedule && <>
                      <h2 className="h-small">Registered events — current page</h2>
                      <p className="muted small">Only registered events on page {result.page} are included. Waitlisted events and other pages are not checked here. The server still checks your full registered schedule when you register.</p>
                      <ScheduleTimeline events={result.items.filter((item) => item.status === 'REGISTERED').map((item) => ({ id: item.enrollmentId, title: item.event.title, startAt: item.event.startAt, endAt: item.event.endAt }))} />
                    </>}
                  </div>
                </section>
              )}
              <div className="my-event-list">
                {result.items.map((item) => <EventSummary key={item.enrollmentId} item={item} tab={tab} />)}
              </div>
              <nav className="pagination" aria-label="My events pages">
                <button
                  className="btn ghost"
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((current) => current - 1)}
                >
                  Previous
                </button>
                <span>Page {result.page} of {result.totalPages} · {result.total} records</span>
                <button
                  className="btn ghost"
                  type="button"
                  disabled={page >= result.totalPages}
                  onClick={() => setPage((current) => current + 1)}
                >
                  Next
                </button>
              </nav>
            </>
          )}
          {result && result.items.some((item) => item.status === 'WAITLISTED' && item.waitlistPosition !== null) && (
            <p className="muted small waitlist-note">A waitlist position is informational and does not guarantee a place.</p>
          )}
        </section>
      </div>
    </Layout>
  );
}

/** Self-cancellation with confirmation; hidden after the midnight cutoff (REQ-REG-10/11, REQ-SAFE-01). */
function CancelSection({ item, onCancelled }: { item: MyEventItem; onCancelled: () => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const active = item.status === 'REGISTERED' || item.status === 'WAITLISTED';
  if (!active || item.tab !== 'upcoming') return null;
  return (
    <section className="answers-section" aria-labelledby="cancel-heading">
      <h2 id="cancel-heading">Cancel participation</h2>
      {item.eventId && <p><Link to={`/events/${item.eventId}`}>Open the event page</Link></p>}
      {item.canCancel ? (
        <button className="btn ghost danger-text" type="button" onClick={() => setOpen(true)}>
          {item.status === 'REGISTERED' ? 'Cancel registration' : 'Leave waitlist'}
        </button>
      ) : (
        <p className="notice">Cancellation is closed. It was available only before {formatKst(item.cancellationDeadline)} (00:00 KST on the event date).</p>
      )}
      <ConfirmDialog
        open={open}
        title="Cancel your enrollment?"
        confirmLabel="Yes, cancel"
        danger
        busy={busy}
        error={error}
        onCancel={() => { setOpen(false); setError(null); }}
        onConfirm={async () => {
          setBusy(true);
          setError(null);
          try {
            await myEventsService.cancel(item.enrollmentId);
            setOpen(false);
            onCancelled();
          } catch (err) {
            setError(err);
          } finally {
            setBusy(false);
          }
        }}
      >
        <p><strong>{item.event.title}</strong> · {formatKst(item.event.startAt)}</p>
        <p>{item.status === 'REGISTERED' ? 'Your seat will be offered to the next person on the waitlist.' : 'You will lose your waitlist position.'} You can re-enroll only while registration is still open, with a new queue position.</p>
      </ConfirmDialog>
    </section>
  );
}

function MyEventDetail({ enrollmentId }: { enrollmentId: string }) {
  const [item, setItem] = useState<MyEventItem | null>(null);
  const [visibility, setVisibility] = useState<EnrollmentVisibility>('PRIVATE');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    myEventsService.detail(enrollmentId)
      .then((detail) => {
        if (!active) return;
        setItem(detail);
        setVisibility(detail.visibility);
      })
      .catch((err: unknown) => {
        if (active) setError(err instanceof Error ? err.message : 'Event details could not be loaded.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [enrollmentId, reload]);

  const saveVisibility = async (event: FormEvent) => {
    event.preventDefault();
    if (saving || !item) return;
    setSaving(true);
    setSaveError('');
    try {
      const updated = await myEventsService.changeVisibility(enrollmentId, visibility);
      setItem(updated);
      setVisibility(updated.visibility);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Visibility could not be saved.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Layout>
      <div className="my-events">
        <p><Link to="/my-events">← Back to My Events</Link></p>
        {loading && <p className="muted" role="status">Loading event details…</p>}
        {!loading && error && (
          <div className="error-panel" role="alert">
            <p>{error}</p>
            <button className="btn ghost" type="button" onClick={() => setReload((count) => count + 1)}>Retry</button>
          </div>
        )}
        {!loading && !error && item && (
          <article className="card detail-card">
            {item.event.deleted ? (
              <div className="notice" role="status"><strong>This event has been deleted.</strong> Only limited event information is available.</div>
            ) : item.status === 'EVENT_CANCELLED' || item.event.state === 'CANCELLED' ? (
              <div className="notice" role="status"><strong>This event was cancelled.</strong> This page is read-only.</div>
            ) : null}
            <p className="organizer">{item.event.organizationName}</p>
            <h1>{item.event.title}</h1>
            <dl className="my-event-meta">
              <div><dt>Starts</dt><dd>{formatKst(item.event.startAt)}</dd></div>
              <div><dt>Ends</dt><dd>{formatKst(item.event.endAt)}</dd></div>
              {item.event.location && <div><dt>Location</dt><dd>{item.event.location}</dd></div>}
              <div><dt>Application status</dt><dd>{enrollmentLabel(item, item.tab)}</dd></div>
              <div><dt>Visibility</dt><dd><VisibilityLabel value={item.visibility} /></dd></div>
              {item.status === 'WAITLISTED' && item.waitlistPosition !== null && (
                <div><dt>Waitlist position</dt><dd>{item.waitlistPosition}</dd></div>
              )}
              {item.cancelledAt && <div><dt>Cancelled at</dt><dd>{formatKst(item.cancelledAt)}</dd></div>}
              {item.cancellation?.eventReason && <div><dt>Event cancellation reason</dt><dd>{item.cancellation.eventReason}</dd></div>}
              {item.cancellationDeadline && item.tab === 'upcoming' && (
                <div className="deadline-note">
                  <dt>Cancellation deadline information</dt>
                  <dd>
                    The cancellation deadline is before {formatKst(item.cancellationDeadline)}.
                    This is 00:00 KST on the event start date, not 24 hours before the event; cancellation is unavailable at or after this time.
                  </dd>
                </div>
              )}
            </dl>

            {item.visibilityEditable && (
              <form className="visibility-form" onSubmit={saveVisibility}>
                <label htmlFor="enrollment-visibility">Visibility</label>
                <p className="muted small">Public means “Public to friends”; it is not internet-wide.</p>
                <select
                  id="enrollment-visibility"
                  value={visibility}
                  disabled={saving}
                  onChange={(event) => {
                    setVisibility(event.target.value as EnrollmentVisibility);
                    setSaveError('');
                  }}
                  aria-describedby={saveError ? 'visibility-error' : undefined}
                >
                  <option value="PRIVATE">Private</option>
                  <option value="PUBLIC">Public to friends</option>
                </select>
                {saveError && <p id="visibility-error" className="error" role="alert">{saveError}</p>}
                <button className="btn primary" type="submit" disabled={saving}>
                  {saving ? 'Saving…' : 'Save visibility'}
                </button>
              </form>
            )}

            <CancelSection item={item} onCancelled={() => setReload((count) => count + 1)} />

            {item.answers && item.answers.length > 0 && (
              <section className="answers-section" aria-labelledby="submitted-answers">
                <h2 id="submitted-answers">Submitted answers</h2>
                <dl className="answer-list">
                  {item.answers.map((entry, index) => (
                    <div key={`${entry.question}-${index}`}>
                      <dt>{entry.question}</dt>
                      <dd>{entry.answer}</dd>
                    </div>
                  ))}
                </dl>
                <p className="muted small">Submitted answers are read-only.</p>
              </section>
            )}
            {item.answers?.length === 0 && <p className="muted">No submitted answers.</p>}
          </article>
        )}
      </div>
    </Layout>
  );
}

export default function MyEventsPage() {
  const { enrollmentId } = useParams();
  return enrollmentId ? <MyEventDetail enrollmentId={enrollmentId} /> : <MyEventsList />;
}
