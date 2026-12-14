import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ApiError, errorMessage } from '../api/client';
import { eventsApi } from '../api/endpoints';
import { useSession } from '../auth/SessionContext';
import Layout from '../components/Layout';
import { EventAttachmentList } from '../components/Attachments';
import ScheduleTimeline from '../components/ScheduleTimeline';
import { Avatar, Badge, ConfirmDialog, ErrorBanner, EventBanner, Field, Loading, RedirectNotice, useLoader } from '../components/ui';
import { formatKst, formatKstRange } from '../lib/format';
import { AVAILABILITY_LABELS, CATEGORY_LABELS, ENROLLMENT_LABELS, MODE_LABELS, languageText, seatsText } from '../lib/labels';
import type { Conflict, EventDetail, OwnEnrollment, Visibility } from '../types/api';

interface EventTranslation {
  title: string;
  description: string;
  targetLanguage: 'ENGLISH' | 'KOREAN';
}

function EnrollmentPanel({ event, enrollment, onChanged }: { event: EventDetail; enrollment: OwnEnrollment; onChanged: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const active = enrollment.status === 'REGISTERED' || enrollment.status === 'WAITLISTED';
  return (
    <section className="card enrollment-panel" aria-labelledby="my-enrollment">
      <h2 id="my-enrollment" className="h-small">Your enrollment</h2>
      <p><Badge tone={enrollment.status === 'REGISTERED' ? 'ok' : enrollment.status === 'WAITLISTED' ? 'warn' : 'muted'}>{ENROLLMENT_LABELS[enrollment.status]}</Badge>
        {' '}· Visibility: {enrollment.visibility === 'PUBLIC' ? 'Public to friends' : 'Private'}</p>
      {enrollment.status === 'WAITLISTED' && enrollment.waitlistPosition !== null && (
        <p>Waitlist position <strong>{enrollment.waitlistPosition}</strong>. A position is informational and does not guarantee a seat.</p>
      )}
      {enrollment.answers.length > 0 && (
        <dl className="answer-list">
          {enrollment.answers.map((a) => <div key={a.questionId}><dt>{a.label}</dt><dd>{a.value}</dd></div>)}
        </dl>
      )}
      {active && (
        enrollment.canCancel ? (
          <>
            <p className="muted small">You can cancel until {formatKst(enrollment.cancellationCutoff)} (00:00 KST on the event date).</p>
            <button className="btn ghost danger-text" type="button" onClick={() => setConfirming(true)}>
              {enrollment.status === 'REGISTERED' ? 'Cancel registration' : 'Leave waitlist'}
            </button>
          </>
        ) : (
          <p className="notice">Cancellation closed at {formatKst(enrollment.cancellationCutoff)} (00:00 KST on the event date). Contact the organizer at {event.contactEmail} if needed.</p>
        )
      )}
      <p className="small"><Link to={`/my-events/${enrollment.id}`}>Manage in My Events</Link></p>
      <ConfirmDialog
        open={confirming}
        title="Cancel your enrollment?"
        confirmLabel="Yes, cancel"
        danger
        busy={busy}
        error={error}
        onCancel={() => { setConfirming(false); setError(null); }}
        onConfirm={async () => {
          setBusy(true);
          setError(null);
          try {
            await eventsApi.cancelEnrollment(enrollment.id);
            setConfirming(false);
            onChanged();
          } catch (err) {
            setError(err);
          } finally {
            setBusy(false);
          }
        }}
      >
        <p><strong>{event.title}</strong> · {formatKstRange(event.startAt, event.endAt)}</p>
        <p>{enrollment.status === 'REGISTERED' ? 'Your seat will be released and offered to the next person on the waitlist.' : 'You will leave the waitlist and lose your position.'} Re-enrolling later is only possible while registration is open and starts a new queue position.</p>
      </ConfirmDialog>
    </section>
  );
}

function RegistrationForm({ event, defaultVisibility, onDone }: { event: EventDetail; defaultVisibility: Visibility; onDone: (title: string, message: string) => void }) {
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [visibility, setVisibility] = useState<Visibility>(defaultVisibility);
  const [cutoffAck, setCutoffAck] = useState(false);
  const [conflicts, setConflicts] = useState<Conflict[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const fieldErrors = error instanceof ApiError ? error.fieldErrors : {};

  const submit = async (acknowledgeConflicts: boolean) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await eventsApi.register(event.id, { answers, visibility, acknowledgeConflicts, acknowledgeCutoff: cutoffAck });
      setConflicts(null);
      if (result.enrollment.status === 'REGISTERED') onDone('You are registered', 'A confirmation email is on its way.');
      else onDone('You joined the waitlist', `The event is full, so you are at position ${result.enrollment.waitlistPosition} on the waitlist.`);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'CONFLICT_ACK_REQUIRED') setConflicts((err.details.conflicts as Conflict[]) ?? []);
      else setError(err);
    } finally {
      setBusy(false);
    }
  };

  const onSubmit = (e: FormEvent) => { e.preventDefault(); submit(false); };
  const waitlist = event.registerAction === 'JOIN_WAITLIST';

  return (
    <form className="card registration-form" onSubmit={onSubmit} noValidate aria-labelledby="register-heading">
      <h2 id="register-heading" className="h-small">{waitlist ? 'Join the waitlist' : 'Register'}</h2>
      {waitlist && <p className="notice">All seats are taken. You can join the waitlist; seats are offered in order if they become available. A waitlist position does not guarantee a seat.</p>}
      {event.questions.map((q) => (
        <Field key={q.id} label={q.label} required={q.required} error={fieldErrors[`answers.${q.id}`]}>
          {(p) => q.type === 'SINGLE_CHOICE' ? (
            <select {...p} value={answers[q.id] ?? ''} onChange={(e) => setAnswers({ ...answers, [q.id]: e.target.value })}>
              <option value="">{q.required ? 'Choose an option' : 'No answer'}</option>
              {q.options.map((o) => <option key={o} value={o}>{o}</option>)}
            </select>
          ) : (
            <input {...p} maxLength={500} value={answers[q.id] ?? ''} onChange={(e) => setAnswers({ ...answers, [q.id]: e.target.value })} />
          )}
        </Field>
      ))}
      <Field label="Who can see this enrollment?" hint="Public means visible to your accepted friends only, not to everyone." error={fieldErrors.visibility}>
        {(p) => (
          <select {...p} value={visibility} onChange={(e) => setVisibility(e.target.value as Visibility)}>
            <option value="PRIVATE">Private</option>
            <option value="PUBLIC">Public to friends</option>
          </select>
        )}
      </Field>
      {event.cancellationCutoff && !event.registrationAfterCutoff && (
        <p className="muted small">You can cancel until {formatKst(event.cancellationCutoff)} (00:00 KST on the event date).</p>
      )}
      {event.registrationAfterCutoff && (
        <label className="checkbox notice">
          <input type="checkbox" checked={cutoffAck} onChange={(e) => setCutoffAck(e.target.checked)} />
          I understand that self-cancellation closed at {formatKst(event.cancellationCutoff)} and I will not be able to cancel this enrollment.
        </label>
      )}
      {Boolean(error) && !Object.keys(fieldErrors).length && <p className="error" role="alert">{errorMessage(error)}</p>}
      <button className="btn primary" type="submit" disabled={busy || (event.registrationAfterCutoff && !cutoffAck)}>
        {busy ? 'Submitting…' : waitlist ? 'Join waitlist' : 'Register'}
      </button>
      <ConfirmDialog
        open={Boolean(conflicts)}
        title="Schedule conflict"
        confirmLabel={waitlist ? 'Join waitlist anyway' : 'Register anyway'}
        busy={busy}
        onCancel={() => setConflicts(null)}
        onConfirm={() => submit(true)}
      >
        <p>This event overlaps with events you are registered or waitlisted for:</p>
        {conflicts && <ScheduleTimeline focusId={event.id} events={[
          { id: event.id, title: event.title, startAt: event.startAt, endAt: event.endAt },
          ...conflicts.map((c) => ({
            id: c.eventId, title: c.status === 'WAITLISTED' ? `${c.title} (waitlisted)` : c.title, startAt: c.startAt, endAt: c.endAt,
          })),
        ]} />}
        <p>You can still continue. Overlaps are a warning, not a restriction.</p>
      </ConfirmDialog>
    </form>
  );
}

export default function EventDetailPage() {
  const { eventId = '' } = useParams();
  const { me } = useSession();
  const navigate = useNavigate();
  const [message, setMessage] = useState('');
  const [registered, setRegistered] = useState<{ title: string; message: string } | null>(null);
  const [translation, setTranslation] = useState<EventTranslation | null>(null);
  const [translationError, setTranslationError] = useState<unknown>(null);
  const [translating, setTranslating] = useState(false);
  const { data, error, loading, reload } = useLoader(() => eventsApi.detail(eventId), [eventId]);

  useEffect(() => { setMessage(''); setTranslation(null); setTranslationError(null); }, [eventId]);

  const translateEvent = async (targetLanguage: 'ENGLISH' | 'KOREAN') => {
    if (translating) return;
    setTranslating(true);
    setTranslationError(null);
    try {
      setTranslation(await eventsApi.translate(eventId, targetLanguage));
    } catch (err) {
      setTranslationError(err);
    } finally {
      setTranslating(false);
    }
  };
  const translationErrorMessage = translationError ? errorMessage(translationError) : '';

  return (
    <Layout>
      <p><button className="btn link" type="button" onClick={() => navigate(-1)}>← Back</button></p>
      {loading && <Loading label="Loading event…" />}
      {!loading && Boolean(error) && (
        error instanceof ApiError && error.status === 404
          ? <div className="notice" role="alert">This event is not available. It may be a draft, or you may not have access to it.</div>
          : <ErrorBanner error={error} onRetry={reload} />
      )}
      {!loading && data && data.deleted && (
        <article className="card">
          <div className="notice" role="status"><strong>This event has been deleted.</strong> Only limited information is retained.</div>
          <p className="organizer">{data.organization.name}</p>
          <h1>{data.title}</h1>
          <p>{formatKstRange(data.startAt, data.endAt)}</p>
        </article>
      )}
      {!loading && data && !data.deleted && (
        <div className="detail-layout">
          <article className="card detail-card">
            {data.state === 'CANCELLED' && (
              <div className="notice" role="status"><strong>This event was cancelled.</strong>{data.cancellationReason ? ` Reason: ${data.cancellationReason}` : ''} This page is read-only.</div>
            )}
            <EventBanner className="detail-image" url={data.imageUrl} alt={data.imageAlt} title={translation?.title ?? data.title} caption={data.organization.name} />
            <p className="organizer">{data.organization.name}</p>
            <h1>{translation?.title ?? data.title}</h1>
            <div className="translation-controls" aria-label="Event content translation">
              {translation ? (
                <>
                  <span className="translation-label" role="status">Translated into {translation.targetLanguage === 'ENGLISH' ? 'English' : 'Korean'}</span>
                  <button className="btn ghost small-btn" type="button" onClick={() => setTranslation(null)}>Show original content</button>
                </>
              ) : (
                <>
                  <button className="btn ghost small-btn" type="button" disabled={translating} onClick={() => translateEvent('ENGLISH')}>Translate to English</button>
                  <button className="btn ghost small-btn" type="button" disabled={translating} onClick={() => translateEvent('KOREAN')}>Translate to Korean</button>
                </>
              )}
            </div>
            {translating && <p className="muted small" role="status">Translating event title and description… Original content remains displayed.</p>}
            {translationError !== null && (
              <p className="error" role="alert">
                Translation failed: {String(translationErrorMessage)} The original event content is unchanged.
              </p>
            )}
            <p><Badge tone={data.availability === 'OPEN' ? 'ok' : data.availability === 'FULL' ? 'warn' : 'muted'}>{AVAILABILITY_LABELS[data.availability]}</Badge></p>
            <dl className="my-event-meta">
              <div><dt>When</dt><dd>{formatKstRange(data.startAt, data.endAt)}</dd></div>
              <div><dt>Mode</dt><dd>{MODE_LABELS[data.mode]}</dd></div>
              {data.venue && data.mode !== 'ONLINE' && <div><dt>Venue</dt><dd>{data.venue}</dd></div>}
              {data.meetingUrlStatus === 'AVAILABLE' && data.meetingUrl && (
                <div><dt>Meeting link</dt><dd><a href={data.meetingUrl} target="_blank" rel="noopener noreferrer nofollow">{data.meetingUrl}</a></dd></div>
              )}
              {data.meetingUrlStatus === 'REGISTERED_ONLY' && (
                <div><dt>Meeting link</dt><dd className="muted">Shown here and emailed once you are registered.</dd></div>
              )}
              <div><dt>Category</dt><dd>{CATEGORY_LABELS[data.category]}</dd></div>
              <div><dt>Language</dt><dd>{languageText(data.language, data.languageLabel)}</dd></div>
              <div><dt>Capacity</dt><dd>{seatsText(data)}</dd></div>
              <div><dt>Register before</dt><dd>{formatKst(data.registrationDeadline)}</dd></div>
              {data.cancellationCutoff && <div><dt>Cancellation closes</dt><dd>{formatKst(data.cancellationCutoff)}</dd></div>}
              <div><dt>Contact</dt><dd><a href={`mailto:${data.contactEmail}`}>{data.contactEmail}</a>{data.contactText ? ` · ${data.contactText}` : ''}</dd></div>
              {data.tags && <div><dt>Tags</dt><dd>{data.tags}</dd></div>}
            </dl>
            <h2 className="h-small">About this event</h2>
            <p className="pre-wrap">{translation?.description ?? data.description}</p>
            <EventAttachmentList eventId={data.id} files={data.attachments ?? []} />
            {data.canManage && <p className="small muted">You manage this event. <Link to={me?.isAdmin ? `/admin/events/${data.id}/edit` : `/organizer/events/${data.id}/edit`}>Open editor</Link></p>}
          </article>

          <aside className="detail-side">
            {message && <p className="notice" role="status">{message}</p>}
            {data.myEnrollment && (data.myEnrollment.status === 'REGISTERED' || data.myEnrollment.status === 'WAITLISTED') ? (
              <EnrollmentPanel event={data} enrollment={data.myEnrollment} onChanged={() => { setMessage('Your enrollment was cancelled.'); reload(); }} />
            ) : data.canRegister && me ? (
              <RegistrationForm event={data} defaultVisibility={me.defaultVisibility} onDone={(title, text) => setRegistered({ title, message: text })} />
            ) : (
              <section className="card">
                <p className="h-small">{AVAILABILITY_LABELS[data.availability]}</p>
                <p className="muted">New registration is not available for this event.</p>
                {data.myEnrollment && <p>Your last enrollment: {ENROLLMENT_LABELS[data.myEnrollment.status]}</p>}
              </section>
            )}
            <section className="card" aria-labelledby="friends-attending">
              <h2 id="friends-attending" className="h-small">Friends attending ({data.friendsAttendingCount})</h2>
              {data.friendsAttending.length === 0 ? (
                <p className="muted small">No friends have shared that they are attending. Private registrations are never shown.</p>
              ) : (
                <ul className="people">
                  {data.friendsAttending.map((f) => (
                    <li key={f.id}><Avatar url={f.pictureUrl} name={f.name} size={28} /> <Link to={`/users/${f.id}`}>{f.name}</Link></li>
                  ))}
                </ul>
              )}
            </section>
          </aside>
        </div>
      )}
      {registered && <RedirectNotice title={registered.title} message={registered.message} to="/discover" destination="Discover" />}
    </Layout>
  );
}
