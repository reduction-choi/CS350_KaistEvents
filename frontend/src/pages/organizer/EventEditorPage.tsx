import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ApiError, errorMessage } from '../../api/client';
import { hostApi, imagesApi, organizerApi, type HostScope } from '../../api/endpoints';
import { useSession } from '../../auth/SessionContext';
import Layout from '../../components/Layout';
import { AttachmentsEditor } from '../../components/Attachments';
import { Badge, ConfirmDialog, DateInput, ErrorBanner, EventBanner, Field, FileInput, Loading, RedirectNotice } from '../../components/ui';
import { formatKst, formatKstRange, fromKstInput, isKstInput, toKstInput } from '../../lib/format';
import { CATEGORY_LABELS, LANGUAGE_LABELS, MODE_LABELS, STATE_LABELS, languageText } from '../../lib/labels';
import type { Category, EditorEvent, Language, Mode, Question } from '../../types/api';

interface FormState {
  title: string; description: string; category: string; tags: string; language: string; languageLabel: string;
  mode: string; venue: string; meetingUrl: string; capacity: string; unlimited: boolean; startAt: string; endAt: string;
  registrationDeadline: string; contactEmail: string; contactText: string; imageId: string | null; imageUrl: string | null; imageAlt: string;
}

const EMPTY: FormState = {
  title: '', description: '', category: '', tags: '', language: '', languageLabel: '', mode: '', venue: '', meetingUrl: '',
  capacity: '', unlimited: false, startAt: '', endAt: '', registrationDeadline: '', contactEmail: '', contactText: '',
  imageId: null, imageUrl: null, imageAlt: '',
};

const CRITICAL: Array<[keyof FormState, string]> = [
  ['startAt', 'Start'], ['endAt', 'End'], ['mode', 'Mode'], ['venue', 'Venue'], ['meetingUrl', 'Meeting URL'],
  ['language', 'Language'], ['languageLabel', 'Language label'], ['description', 'Description'], ['contactEmail', 'Contact email'],
  ['contactText', 'Contact'], ['registrationDeadline', 'Registration deadline'],
];

function fromEvent(e: EditorEvent): FormState {
  return {
    title: e.title ?? '', description: e.description ?? '', category: e.category ?? '', tags: e.tags ?? '', language: e.language ?? '',
    languageLabel: e.languageLabel ?? '', mode: e.mode ?? '', venue: e.venue ?? '', meetingUrl: e.meetingUrl ?? '',
    capacity: e.capacity == null ? '' : String(e.capacity), unlimited: e.unlimited, startAt: toKstInput(e.startAt), endAt: toKstInput(e.endAt),
    registrationDeadline: toKstInput(e.registrationDeadline), contactEmail: e.contactEmail ?? '', contactText: e.contactText ?? '',
    imageId: e.imageId, imageUrl: e.imageUrl, imageAlt: e.imageAlt ?? '',
  };
}

function toBody(f: FormState) {
  return {
    title: f.title, description: f.description, category: f.category || null, tags: f.tags, language: f.language || null,
    languageLabel: f.languageLabel, mode: f.mode || null, venue: f.venue, meetingUrl: f.meetingUrl,
    capacity: f.unlimited || f.capacity.trim() === '' ? null : Number(f.capacity), unlimited: f.unlimited,
    startAt: fromKstInput(f.startAt), endAt: fromKstInput(f.endAt), registrationDeadline: fromKstInput(f.registrationDeadline),
    contactEmail: f.contactEmail, contactText: f.contactText, imageId: f.imageId, imageAlt: f.imageAlt,
  };
}

type DraftQuestion = { id?: string; label: string; type: Question['type']; required: boolean; options: string[] };

function QuestionsEditor({ event, scope, onSaved }: { event: EditorEvent; scope: HostScope; onSaved: (e: EditorEvent) => void }) {
  const [items, setItems] = useState<DraftQuestion[]>(event.questions.map((q) => ({ ...q })));
  const [error, setError] = useState<unknown>(null);
  const [saved, setSaved] = useState('');
  const locked = event.formLocked || event.state === 'COMPLETED' || event.state === 'CANCELLED';
  const fe = error instanceof ApiError ? error.fieldErrors : {};
  const update = (i: number, patch: Partial<DraftQuestion>) => setItems(items.map((q, j) => (j === i ? { ...q, ...patch } : q)));
  const move = (i: number, d: number) => {
    const next = [...items];
    const [q] = next.splice(i, 1);
    next.splice(i + d, 0, q);
    setItems(next);
  };
  return (
    <section className="card stack" aria-labelledby="q-h">
      <h2 id="q-h" className="h-small">Optional registration questions</h2>
      <p className="muted small">Up to ten Short text or Single choice questions. Questions lock permanently after the first registration or waitlist entry. Never ask for passwords, government ID numbers or bank/financial account details; file uploads are not supported.</p>
      {locked && <p className="notice">{event.formLocked ? 'Locked: someone has already enrolled, so questions can no longer change.' : 'This event is read-only.'}</p>}
      {items.map((q, i) => (
        <fieldset key={q.id ?? `new-${i}`} className="question" disabled={locked}>
          <legend>Question {i + 1}</legend>
          <Field label="Label" required error={fe[`questions.${i}.label`]}>
            {(p) => <input {...p} maxLength={200} value={q.label} onChange={(e) => update(i, { label: e.target.value })} />}
          </Field>
          <div className="two-col">
            <Field label="Type" error={fe[`questions.${i}.type`]}>
              {(p) => (
                <select {...p} value={q.type} onChange={(e) => update(i, { type: e.target.value as Question['type'], options: e.target.value === 'SINGLE_CHOICE' ? (q.options.length ? q.options : ['', '']) : [] })}>
                  <option value="SHORT_TEXT">Short text (up to 500 characters)</option>
                  <option value="SINGLE_CHOICE">Single choice</option>
                </select>
              )}
            </Field>
            <label className="checkbox"><input type="checkbox" checked={q.required} onChange={(e) => update(i, { required: e.target.checked })} />Required</label>
          </div>
          {q.type === 'SINGLE_CHOICE' && (
            <Field label="Options (one per line, 2 to 10)" error={fe[`questions.${i}.options`]}>
              {(p) => <textarea {...p} rows={4} value={q.options.join('\n')} onChange={(e) => update(i, { options: e.target.value.split('\n') })} />}
            </Field>
          )}
          <div className="row wrap">
            <button className="btn ghost small-btn" type="button" disabled={i === 0} onClick={() => move(i, -1)}>Move up</button>
            <button className="btn ghost small-btn" type="button" disabled={i === items.length - 1} onClick={() => move(i, 1)}>Move down</button>
            <button className="btn ghost small-btn danger-text" type="button" onClick={() => setItems(items.filter((_, j) => j !== i))}>Remove</button>
          </div>
        </fieldset>
      ))}
      {!locked && (
        <div className="row wrap">
          <button className="btn ghost" type="button" disabled={items.length >= 10} onClick={() => setItems([...items, { label: '', type: 'SHORT_TEXT', required: false, options: [] }])}>+ Add question</button>
          <button className="btn primary" type="button" onClick={async () => {
            setError(null); setSaved('');
            try {
              const result = await hostApi(scope).saveQuestions(event.id, items.map((q) => ({ ...q, options: q.type === 'SINGLE_CHOICE' ? q.options.map((o) => o.trim()).filter(Boolean) : null })));
              setItems(result.questions.map((q) => ({ ...q })));
              setSaved('Questions saved.');
              onSaved(result);
            } catch (err) { setError(err); }
          }}>Save questions</button>
        </div>
      )}
      {Boolean(error) && <p className="error" role="alert">{errorMessage(error)}</p>}
      {saved && <p className="notice" role="status">{saved}</p>}
    </section>
  );
}

function Preview({ f, orgName }: { f: FormState; orgName: string }) {
  const online = f.mode === 'ONLINE' || f.mode === 'HYBRID';
  return (
    <article className="card detail-card preview" aria-label="Preview">
      <Badge tone="info">Preview – not yet saved</Badge>
      <EventBanner className="detail-image" url={f.imageUrl} alt={f.imageAlt} title={f.title || 'Untitled event'} caption={orgName} />
      <p className="organizer">{orgName}</p>
      <h1>{f.title || 'Untitled event'}</h1>
      <dl className="my-event-meta">
        <div><dt>When</dt><dd>{formatKstRange(fromKstInput(f.startAt), fromKstInput(f.endAt))}</dd></div>
        <div><dt>Mode</dt><dd>{f.mode ? MODE_LABELS[f.mode as Mode] : '—'}</dd></div>
        {f.venue && <div><dt>Venue</dt><dd>{f.venue}</dd></div>}
        {online && f.meetingUrl && <div><dt>Meeting link</dt><dd>{f.meetingUrl} (shown to Registered students only)</dd></div>}
        <div><dt>Category</dt><dd>{f.category ? CATEGORY_LABELS[f.category as Category] : '—'}</dd></div>
        <div><dt>Language</dt><dd>{languageText((f.language || null) as Language | null, f.languageLabel)}</dd></div>
        <div><dt>Capacity</dt><dd>{f.unlimited ? 'Unlimited' : f.capacity || '—'}</dd></div>
        <div><dt>Register before</dt><dd>{formatKst(fromKstInput(f.registrationDeadline))}</dd></div>
        <div><dt>Contact</dt><dd>{f.contactEmail} {f.contactText}</dd></div>
      </dl>
      <p className="pre-wrap">{f.description}</p>
    </article>
  );
}

/** Shared editor for organizers (/organizer) and Admins (/admin) – SRS 3.1.6, REQ-EVENT. */
export default function EventEditorPage({ scope = 'organizer' }: { scope?: HostScope }) {
  const { eventId } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { me } = useSession();
  const isNew = !eventId;
  const [event, setEvent] = useState<EditorEvent | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY);
  const [initial, setInitial] = useState<FormState>(EMPTY);
  const [organizationId, setOrganizationId] = useState(params.get('org') ?? me?.organizerAssignments.find((a) => a.status === 'ACTIVE')?.organization.id ?? '');
  const [loading, setLoading] = useState(!isNew);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [error, setError] = useState<unknown>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(false);
  const [confirmCritical, setConfirmCritical] = useState<string[] | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [localErrors, setLocalErrors] = useState<Record<string, string>>({});
  const [done, setDone] = useState<{ title: string; message: string } | null>(null);

  const load = (id: string) => {
    setLoading(true);
    setLoadError(null);
    hostApi(scope).get(id)
      .then((e) => { setEvent(e); const f = fromEvent(e); setForm(f); setInitial(f); })
      .catch(setLoadError)
      .finally(() => setLoading(false));
  };
  useEffect(() => { if (eventId) load(eventId); }, [eventId]); // eslint-disable-line react-hooks/exhaustive-deps

  const state = event?.state ?? 'DRAFT';
  const readOnly = Boolean(event && (state === 'COMPLETED' || state === 'CANCELLED' || event.deletedAt));
  const started = Boolean(event?.startAt && new Date(event.startAt) <= new Date() && state !== 'DRAFT');
  const fe = { ...(error instanceof ApiError ? error.fieldErrors : {}), ...localErrors };
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((f) => ({ ...f, [key]: value }));
  const criticalChanges = useMemo(() => CRITICAL.filter(([k]) => form[k] !== initial[k]).map(([, label]) => label), [form, initial]);

  const validateLocal = () => {
    const errors: Record<string, string> = {};
    if (!form.title.trim()) errors.title = 'A title is required.';
    if (!form.unlimited && form.capacity.trim() && !/^\d+$/.test(form.capacity.trim())) errors.capacity = 'Capacity must be a whole number from 1 to 10000.';
    for (const key of ['startAt', 'endAt', 'registrationDeadline'] as const) {
      if (form[key] && !isKstInput(form[key])) errors[key] = 'Enter a valid date and time as YYYY-MM-DD HH:MM (24-hour).';
    }
    setLocalErrors(errors);
    return Object.keys(errors).length === 0;
  };

  /** `openEditor`: after creating a new draft, move to its edit URL (skipped when publishing right away). */
  const save = async ({ openEditor = true } = {}): Promise<EditorEvent | null> => {
    if (!validateLocal()) return null;
    setBusy(true); setError(null); setMessage('');
    try {
      let result: EditorEvent;
      if (isNew && !event) {
        result = await organizerApi.createDraft({ organizationId, ...toBody(form) });
        if (openEditor) navigate(`/organizer/events/${result.id}/edit`, { replace: true });
      } else {
        result = await hostApi(scope).update(event!.id, { revision: event!.revision, ...toBody(form) });
      }
      setEvent(result);
      const f = fromEvent(result);
      setForm(f); setInitial(f);
      setMessage(state === 'DRAFT' ? 'Draft saved.' : 'Changes saved. Participants were emailed about important changes.');
      return result;
    } catch (err) {
      setError(err);
      return null;
    } finally {
      setBusy(false);
    }
  };

  /** Drafts stay open for questions and attachments; finished edits of a published event leave the editor. */
  const saveChanges = async () => {
    const published = Boolean(event) && state !== 'DRAFT';
    const emailed = criticalChanges.length > 0;
    const result = await save();
    if (result && published) {
      setDone({
        title: 'Changes saved',
        message: emailed ? 'Registered and waitlisted students were emailed about the important changes.' : 'The event is updated.',
      });
    }
  };

  const onSave = () => {
    if (event && state !== 'DRAFT' && criticalChanges.length) setConfirmCritical(criticalChanges);
    else saveChanges();
  };

  const onPublish = async () => {
    const saved = await save({ openEditor: false });
    if (!saved) return;
    setBusy(true); setError(null);
    try {
      const result = await organizerApi.publish(saved.id, saved.revision);
      setEvent(result);
      setDone({ title: 'Event published', message: `“${result.title}” is now visible in Discover.` });
    } catch (err) { setError(err); } finally { setBusy(false); }
  };

  const uploadImage = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    try {
      const image = await imagesApi.upload(file);
      setForm((f) => ({ ...f, imageId: image.id, imageUrl: image.url }));
    } catch (err) { setError(err); }
  };

  if (loading) return <Layout><Loading label="Loading event…" /></Layout>;
  if (loadError) return <Layout><ErrorBanner error={loadError} onRetry={() => eventId && load(eventId)} /></Layout>;

  const backTo = scope === 'admin' ? '/admin/events' : `/organizer?org=${event?.organization.id ?? organizationId}`;
  const orgName = event?.organization.name ?? me?.organizerAssignments.find((a) => a.organization.id === organizationId)?.organization.name ?? '';
  const generalError = error && !(error instanceof ApiError && Object.keys(error.fieldErrors).length) ? errorMessage(error) : null;
  const disabled = readOnly || started;

  return (
    <Layout>
      <p><Link to={backTo}>← Back</Link></p>
      <div className="toolbar">
        <h1>{isNew && !event ? 'Create event' : 'Edit event'}</h1>
        <Badge tone="info">{STATE_LABELS[state]}</Badge>
        {event && <span className="muted small">Revision {event.revision}</span>}
      </div>
      <p className="muted">Organization: <strong>{orgName || '—'}</strong>{event ? ` · ${event.registeredCount} registered · ${event.waitlistedCount} waitlisted` : ''}</p>
      {readOnly && <p className="notice" role="status">This event is {event?.deletedAt ? 'deleted' : STATE_LABELS[state].toLowerCase()} and read-only.</p>}
      {started && !readOnly && <p className="notice" role="status">The event has started; details can no longer be edited.</p>}
      {state !== 'DRAFT' && !readOnly && !started && (
        <p className="notice">Editing the time, venue, meeting URL, language, description, contact or deadline emails every registered and waitlisted student.</p>
      )}
      {error instanceof ApiError && error.code === 'STALE_REVISION' && (
        <div className="error-panel" role="alert">
          <p>{error.message}</p>
          <button className="btn ghost" type="button" onClick={() => event && load(event.id)}>Load current data</button>
        </div>
      )}

      {isNew && !event && (
        <Field label="Organization" required>
          {(p) => (
            <select {...p} value={organizationId} onChange={(e) => setOrganizationId(e.target.value)}>
              {me?.organizerAssignments.filter((a) => a.status === 'ACTIVE').map((a) => <option key={a.organization.id} value={a.organization.id}>{a.organization.name}</option>)}
            </select>
          )}
        </Field>
      )}

      <div className="row wrap toolbar-actions">
        <button className={`btn ${preview ? 'ghost' : 'primary'}`} type="button" onClick={() => setPreview(false)} aria-pressed={!preview}>Edit</button>
        <button className={`btn ${preview ? 'primary' : 'ghost'}`} type="button" onClick={() => setPreview(true)} aria-pressed={preview}>Preview</button>
      </div>

      {preview ? <Preview f={form} orgName={orgName} /> : (
        <form className="editor" noValidate onSubmit={(e) => { e.preventDefault(); onSave(); }}>
          <fieldset className="card stack" disabled={disabled}>
            <legend className="h-small">Event details</legend>
            <Field label="Title" required error={fe.title}>{(p) => <input {...p} maxLength={160} value={form.title} onChange={(e) => set('title', e.target.value)} />}</Field>
            <Field label="Description" required error={fe.description}>{(p) => <textarea {...p} rows={6} maxLength={10000} value={form.description} onChange={(e) => set('description', e.target.value)} />}</Field>
            <div className="two-col">
              <Field label="Category" required error={fe.category}>
                {(p) => <select {...p} value={form.category} onChange={(e) => set('category', e.target.value)}><option value="">Choose…</option>{Object.entries(CATEGORY_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}
              </Field>
              <Field label="Tags (optional)" hint="Comma separated, 200 characters total" error={fe.tags}>{(p) => <input {...p} maxLength={200} value={form.tags} onChange={(e) => set('tags', e.target.value)} />}</Field>
            </div>
            <div className="two-col">
              <Field label="Language" required error={fe.language}>
                {(p) => <select {...p} value={form.language} onChange={(e) => set('language', e.target.value)}><option value="">Choose…</option>{Object.entries(LANGUAGE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}
              </Field>
              {form.language === 'OTHER' && <Field label="Language name" required error={fe.languageLabel}>{(p) => <input {...p} maxLength={50} value={form.languageLabel} onChange={(e) => set('languageLabel', e.target.value)} />}</Field>}
            </div>
            <div className="two-col">
              <Field label="Starts (KST)" required error={fe.startAt}>{(p) => <DateInput control={p} withTime calendarLabel="Choose start date and time" value={form.startAt} onChange={(v) => set('startAt', v)} />}</Field>
              <Field label="Ends (KST)" required error={fe.endAt}>{(p) => <DateInput control={p} withTime calendarLabel="Choose end date and time" value={form.endAt} onChange={(v) => set('endAt', v)} />}</Field>
            </div>
            <Field label="Registration deadline (KST)" required hint="Must be in the future and no later than the start. It cannot be changed after it passes." error={fe.registrationDeadline}>
              {(p) => <DateInput control={p} withTime calendarLabel="Choose registration deadline" value={form.registrationDeadline} onChange={(v) => set('registrationDeadline', v)} />}
            </Field>
            <Field label="Mode" required error={fe.mode}>
              {(p) => <select {...p} value={form.mode} onChange={(e) => set('mode', e.target.value)}><option value="">Choose…</option>{Object.entries(MODE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}
            </Field>
            {(form.mode === 'IN_PERSON' || form.mode === 'HYBRID') && <Field label="Venue" required error={fe.venue}>{(p) => <input {...p} maxLength={300} value={form.venue} onChange={(e) => set('venue', e.target.value)} />}</Field>}
            {(form.mode === 'ONLINE' || form.mode === 'HYBRID') && (
              <Field label="Meeting URL (HTTPS)" required hint="Only Registered students see it." error={fe.meetingUrl}>
                {(p) => <input {...p} type="url" maxLength={500} value={form.meetingUrl} onChange={(e) => set('meetingUrl', e.target.value)} placeholder="https://" />}
              </Field>
            )}
            <div className="two-col">
              <Field label="Capacity" required={!form.unlimited} hint={event && state !== 'DRAFT' ? `Cannot be lower than the ${event.registeredCount} registered students.` : '1 to 10000'} error={fe.capacity}>
                {(p) => <input {...p} inputMode="numeric" value={form.unlimited ? '' : form.capacity} disabled={form.unlimited} onChange={(e) => set('capacity', e.target.value)} />}
              </Field>
              <label className="checkbox"><input type="checkbox" checked={form.unlimited} onChange={(e) => set('unlimited', e.target.checked)} />Unlimited capacity</label>
            </div>
            <div className="two-col">
              <Field label="Contact email" required error={fe.contactEmail}>{(p) => <input {...p} type="email" value={form.contactEmail} onChange={(e) => set('contactEmail', e.target.value)} />}</Field>
              <Field label="Contact details (optional)" error={fe.contactText}>{(p) => <input {...p} maxLength={500} value={form.contactText} onChange={(e) => set('contactText', e.target.value)} />}</Field>
            </div>
            <Field label="Event image (optional)" hint="JPEG or PNG, up to 5 MiB and 4096×4096 pixels. Without an image the default banner is shown." error={fe.imageId ?? fe.file}>
              {(p) => <FileInput key={form.imageId ?? 'no-image'} control={p} accept="image/jpeg,image/png" onFile={uploadImage} />}
            </Field>
            {form.imageUrl && (
              <div className="row wrap">
                <img className="editor-image" src={form.imageUrl} alt={form.imageAlt || 'Uploaded event image'} />
                <button className="btn ghost small-btn danger-text" type="button" onClick={() => setForm((f) => ({ ...f, imageId: null, imageUrl: null, imageAlt: '' }))}>Remove image</button>
              </div>
            )}
            {form.imageId && (
              <Field label="Image description (alternative text)" required hint="1 to 200 characters, for screen-reader users." error={fe.imageAlt}>
                {(p) => <input {...p} maxLength={200} value={form.imageAlt} onChange={(e) => set('imageAlt', e.target.value)} />}
              </Field>
            )}
          </fieldset>

          {generalError && <p className="error" role="alert">{generalError}</p>}
          {message && <p className="notice" role="status">{message}</p>}
          {!disabled && (
            <div className="row wrap sticky-actions">
              <button className="btn ghost" type="submit" disabled={busy}>{state === 'DRAFT' ? 'Save draft' : 'Save changes'}</button>
              {state === 'DRAFT' && scope === 'organizer' && <button className="btn primary" type="button" disabled={busy} onClick={onPublish}>Publish</button>}
              {event && (state === 'PUBLISHED' || state === 'REGISTRATION_CLOSED') && (
                <button className="btn ghost danger-text" type="button" onClick={() => setConfirmCancel(true)}>Cancel event</button>
              )}
            </div>
          )}
        </form>
      )}

      {event && <QuestionsEditor key={`${event.id}-${event.formLocked}`} event={event} scope={scope} onSaved={(e) => setEvent(e)} />}
      {event && (
        <AttachmentsEditor
          eventId={event.id}
          files={event.attachments ?? []}
          scope={scope}
          readOnly={readOnly}
          onChange={(attachments) => setEvent({ ...event, attachments })}
        />
      )}
      {event && state !== 'DRAFT' && <p><Link to={scope === 'admin' ? `/admin/events/${event.id}/participants` : `/organizer/events/${event.id}/participants`}>View registrations →</Link></p>}

      <ConfirmDialog
        open={Boolean(confirmCritical)}
        title="Notify participants about these changes?"
        confirmLabel="Save and notify"
        busy={busy}
        onCancel={() => setConfirmCritical(null)}
        onConfirm={async () => { setConfirmCritical(null); await saveChanges(); }}
      >
        <p>The following important fields changed. All {event ? event.registeredCount + event.waitlistedCount : 0} registered and waitlisted students will receive an email with the previous and new values:</p>
        <ul>{confirmCritical?.map((c) => <li key={c}>{c}</li>)}</ul>
      </ConfirmDialog>

      <ConfirmDialog
        open={confirmCancel}
        title={`Cancel “${event?.title}”?`}
        confirmLabel="Cancel event"
        danger
        busy={busy}
        error={error}
        confirmDisabled={!cancelReason.trim()}
        onCancel={() => setConfirmCancel(false)}
        onConfirm={async () => {
          if (!event) return;
          setBusy(true); setError(null);
          try {
            const result = await hostApi(scope).cancel(event.id, cancelReason);
            setEvent(result); setConfirmCancel(false); setMessage('Event cancelled. Participants are being notified.');
          } catch (err) { setError(err); } finally { setBusy(false); }
        }}
      >
        <p>This is final. All {event ? event.registeredCount + event.waitlistedCount : 0} active enrollments become “Event cancelled”, reminders stop and everyone is emailed.</p>
        <Field label="Reason (shown to participants)" required>
          {(p) => <textarea {...p} rows={3} maxLength={1000} value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} />}
        </Field>
      </ConfirmDialog>
      {done && (
        <RedirectNotice title={done.title} message={done.message} to={backTo}
          destination={scope === 'admin' ? 'the event list' : 'your dashboard'} />
      )}
    </Layout>
  );
}
