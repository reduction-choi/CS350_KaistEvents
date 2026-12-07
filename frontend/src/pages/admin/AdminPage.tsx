import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link, NavLink, useParams } from 'react-router-dom';
import { errorMessage } from '../../api/client';
import { adminApi, kaistSyncApi } from '../../api/endpoints';
import Layout from '../../components/Layout';
import { Badge, ConfirmDialog, DateInput, ErrorBanner, Field, Loading, Pagination, fieldError, useLoader, useReauth } from '../../components/ui';
import { formatKst } from '../../lib/format';
import { STATE_LABELS } from '../../lib/labels';
import type { AdminEventRow, Organization } from '../../types/api';

const SECTIONS = [
  ['organizations', 'Organizations'], ['applications', 'Organizer requests'], ['assignments', 'Assignments'], ['users', 'Users'],
  ['events', 'Events'], ['announcements', 'Announcements'], ['email', 'Email dispatch'], ['kaist', 'KAIST sync'], ['audit', 'Audit records'],
] as const;

/** Reason + confirmation dialog used by destructive admin actions (SRS 3.1.8). */
function ReasonDialog({ open, title, consequence, confirmLabel, onConfirm, onClose, requireReason = true, danger = true }: {
  open: boolean; title: string; consequence: ReactNode; confirmLabel: string; requireReason?: boolean; danger?: boolean;
  onConfirm: (reason: string) => Promise<void>; onClose: () => void;
}) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  return (
    <ConfirmDialog open={open} title={title} confirmLabel={confirmLabel} danger={danger} busy={busy} error={error}
      confirmDisabled={requireReason && !reason.trim()}
      onCancel={() => { setReason(''); setError(null); onClose(); }}
      onConfirm={async () => {
        setBusy(true); setError(null);
        try { await onConfirm(reason); setReason(''); onClose(); } catch (err) { setError(err); } finally { setBusy(false); }
      }}>
      <div>{consequence}</div>
      <Field label={requireReason ? 'Reason' : 'Reason (optional)'} required={requireReason}>
        {(p) => <textarea {...p} rows={3} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} />}
      </Field>
    </ConfirmDialog>
  );
}

/* ------------------------------------------------------------ organizations */

function Organizations() {
  const list = useLoader(() => adminApi.organizations(), []);
  const [editing, setEditing] = useState<Organization | null>(null);
  const [form, setForm] = useState({ name: '', type: 'CLUB', description: '', contactEmail: '', affiliationId: '' });
  const [error, setError] = useState<unknown>(null);
  const [message, setMessage] = useState('');
  const departments = list.data?.items.filter((o) => o.type === 'DEPARTMENT' && o.active) ?? [];

  const startEdit = (o: Organization | null) => {
    setEditing(o);
    setError(null);
    setForm(o ? { name: o.name, type: o.type, description: o.description ?? '', contactEmail: o.contactEmail, affiliationId: o.affiliationId ?? '' }
      : { name: '', type: 'CLUB', description: '', contactEmail: '', affiliationId: '' });
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null); setMessage('');
    const body = { ...form, affiliationId: form.type === 'CLUB' ? form.affiliationId || null : null };
    try {
      if (editing) await adminApi.updateOrganization(editing.id, body);
      else await adminApi.createOrganization(body);
      setMessage(editing ? 'Organization updated.' : 'Organization created.');
      startEdit(null);
      list.reload();
    } catch (err) { setError(err); }
  };

  return (
    <div className="two-panel">
      <form className="card stack" onSubmit={submit} noValidate>
        <h2 className="h-small">{editing ? `Edit ${editing.name}` : 'Create organization'}</h2>
        <Field label="Name" required error={fieldError(error, 'name')}>{(p) => <input {...p} maxLength={120} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />}</Field>
        <Field label="Type" required error={fieldError(error, 'type')}>
          {(p) => <select {...p} value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}><option value="CLUB">Club</option><option value="DEPARTMENT">Department</option></select>}
        </Field>
        {form.type === 'CLUB' && (
          <Field label="Affiliated department (optional)" error={fieldError(error, 'affiliationId')}>
            {(p) => <select {...p} value={form.affiliationId} onChange={(e) => setForm({ ...form, affiliationId: e.target.value })}><option value="">None</option>{departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>}
          </Field>
        )}
        <Field label="Contact email" required error={fieldError(error, 'contactEmail')}>{(p) => <input {...p} type="email" value={form.contactEmail} onChange={(e) => setForm({ ...form, contactEmail: e.target.value })} />}</Field>
        <Field label="Description (optional)" error={fieldError(error, 'description')}>{(p) => <textarea {...p} rows={3} maxLength={1000} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />}</Field>
        {Boolean(error) && !Object.keys((error as { fieldErrors?: object }).fieldErrors ?? {}).length && <p className="error">{errorMessage(error)}</p>}
        {message && <p className="notice" role="status">{message}</p>}
        <div className="row"><button className="btn primary" type="submit">{editing ? 'Save' : 'Create'}</button>{editing && <button className="btn ghost" type="button" onClick={() => startEdit(null)}>Cancel edit</button>}</div>
      </form>
      <section className="card">
        <h2 className="h-small">All organizations</h2>
        {list.loading && <Loading />}
        <ErrorBanner error={list.error} onRetry={list.reload} />
        <ul className="people-list">
          {list.data?.items.map((o) => (
            <li key={o.id}>
              <div className="grow"><strong>{o.name}</strong> <span className="muted small">{o.type === 'CLUB' ? 'Club' : 'Department'}{o.affiliationName ? ` · ${o.affiliationName}` : ''}</span>{!o.active && <> <Badge tone="muted">Inactive</Badge></>}</div>
              <button className="btn ghost small-btn" type="button" onClick={() => startEdit(o)}>Edit</button>
              <button className="btn ghost small-btn" type="button" onClick={async () => { await adminApi.setOrganizationActive(o.id, !o.active); list.reload(); }}>{o.active ? 'Deactivate' : 'Reactivate'}</button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

/* ------------------------------------------------------------ applications */

function Applications() {
  const [status, setStatus] = useState('PENDING');
  const list = useLoader(() => adminApi.applications(status), [status]);
  const [target, setTarget] = useState<null | { id: string; decision: 'approve' | 'reject'; label: string }>(null);
  return (
    <section className="card">
      <div className="toolbar">
        <h2 className="h-small">Organizer requests</h2>
        <label className="push-right">Status{' '}
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            {['PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN'].map((s) => <option key={s}>{s}</option>)}
          </select>
        </label>
      </div>
      {list.loading && <Loading />}
      <ErrorBanner error={list.error} onRetry={list.reload} />
      {list.data?.items.length === 0 && <p className="muted">No {status.toLowerCase()} requests.</p>}
      <ul className="activity-list">
        {list.data?.items.map((a) => (
          <li key={a.id} className="app-item">
            <p><strong>{a.applicant?.name}</strong> ({a.applicant?.email}) → <strong>{a.organization.name}</strong> <Badge tone="info">{a.status}</Badge>
              {a.organizationHasOrganizer && a.status === 'PENDING' && <> <Badge tone="warn">Organization already has an organizer</Badge></>}</p>
            <p className="pre-wrap">{a.justification}</p>
            {a.evidenceUrl && <p><a href={a.evidenceUrl} target="_blank" rel="noopener noreferrer nofollow">Evidence link</a></p>}
            <p className="muted small">Submitted {formatKst(a.createdAt)}{a.decisionReason ? ` · Decision reason: ${a.decisionReason}` : ''}</p>
            {a.status === 'PENDING' && (
              <div className="row">
                <button className="btn primary small-btn" type="button" onClick={() => setTarget({ id: a.id, decision: 'approve', label: `${a.applicant?.name} for ${a.organization.name}` })}>Approve</button>
                <button className="btn ghost small-btn" type="button" onClick={() => setTarget({ id: a.id, decision: 'reject', label: `${a.applicant?.name} for ${a.organization.name}` })}>Reject</button>
              </div>
            )}
          </li>
        ))}
      </ul>
      <ReasonDialog open={Boolean(target)} title={target?.decision === 'approve' ? 'Approve request?' : 'Reject request?'}
        confirmLabel={target?.decision === 'approve' ? 'Approve' : 'Reject'} danger={target?.decision === 'reject'}
        requireReason={target?.decision === 'reject'}
        consequence={<p>{target?.label}. The applicant will be emailed. Approval fails if the organization already has an organizer.</p>}
        onClose={() => setTarget(null)}
        onConfirm={async (reason) => { if (target) { await adminApi.decide(target.id, target.decision, reason); list.reload(); } }} />
    </section>
  );
}

/* ------------------------------------------------------------ assignments */

function Assignments() {
  const list = useLoader(() => adminApi.assignments(), []);
  const { run, dialog } = useReauth();
  const [target, setTarget] = useState<null | { id: string; action: 'suspend' | 'restore' | 'revoke'; label: string }>(null);
  const consequences = {
    suspend: 'Event editing and participant-list access for this organization stop immediately. Events and the student account are unaffected. The organization stays assigned.',
    restore: 'Organizer access for this organization is restored.',
    revoke: 'The organization becomes vacant so a replacement can be approved. The replacement manages the existing events.',
  };
  return (
    <section className="card">
      <h2 className="h-small">Organizer assignments</h2>
      {list.loading && <Loading />}
      <ErrorBanner error={list.error} onRetry={list.reload} />
      <ul className="people-list">
        {list.data?.items.map((a) => (
          <li key={a.id}>
            <div className="grow"><strong>{a.organization.name}</strong> — {a.user.name} ({a.user.email}) <Badge tone={a.status === 'ACTIVE' ? 'ok' : a.status === 'SUSPENDED' ? 'warn' : 'muted'}>{a.status}</Badge>
              {a.statusReason && <div className="muted small">Reason: {a.statusReason}</div>}</div>
            {a.status === 'ACTIVE' && <button className="btn ghost small-btn" type="button" onClick={() => setTarget({ id: a.id, action: 'suspend', label: `${a.user.name} / ${a.organization.name}` })}>Suspend</button>}
            {a.status === 'SUSPENDED' && <button className="btn ghost small-btn" type="button" onClick={() => setTarget({ id: a.id, action: 'restore', label: `${a.user.name} / ${a.organization.name}` })}>Restore</button>}
            {a.status !== 'REVOKED' && <button className="btn ghost small-btn danger-text" type="button" onClick={() => setTarget({ id: a.id, action: 'revoke', label: `${a.user.name} / ${a.organization.name}` })}>Revoke</button>}
          </li>
        ))}
      </ul>
      <ReasonDialog open={Boolean(target)} title={`${target?.action ?? ''} assignment?`} confirmLabel={target?.action ?? 'Confirm'}
        danger={target?.action !== 'restore'}
        consequence={<p><strong>{target?.label}</strong>. {target && consequences[target.action]}</p>}
        onClose={() => setTarget(null)}
        onConfirm={async (reason) => { if (target) { await run(() => adminApi.changeAssignment(target.id, target.action, reason)); list.reload(); } }} />
      {dialog}
    </section>
  );
}

/* ------------------------------------------------------------ users */

function Users() {
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const list = useLoader(() => adminApi.users(search, page), [search, page]);
  const { run, dialog } = useReauth();
  const [target, setTarget] = useState<null | { id: string; name: string; suspend: boolean }>(null);
  return (
    <section className="card">
      <form className="row" onSubmit={(e) => { e.preventDefault(); setSearch(q); setPage(1); }}>
        <label htmlFor="user-q" className="sr-only">Name or email</label>
        <input id="user-q" type="search" placeholder="Name or KAIST email" value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="btn primary" type="submit">Search</button>
      </form>
      {list.loading && <Loading />}
      <ErrorBanner error={list.error} onRetry={list.reload} />
      <div className="table-wrap" role="region" aria-label="Accounts" tabIndex={0}>
        <table>
          <thead><tr><th scope="col">Name</th><th scope="col">Email</th><th scope="col">Status</th><th scope="col">Organizer of</th><th scope="col">Action</th></tr></thead>
          <tbody>
            {list.data?.items.map((u) => (
              <tr key={u.id}>
                <td>{u.name}{u.isAdmin && <> <Badge tone="info">Admin</Badge></>}</td>
                <td>{u.email}</td>
                <td>{u.status}{u.suspendedReason ? ` (${u.suspendedReason})` : ''}</td>
                <td>{u.assignments.map((a) => `${a.organization.name}${a.status === 'SUSPENDED' ? ' (suspended)' : ''}`).join(', ') || '—'}</td>
                <td>
                  {u.status === 'DELETED' ? <span className="muted small">Deleted by owner</span> : (
                    <button className="btn ghost small-btn" type="button" onClick={() => setTarget({ id: u.id, name: u.name, suspend: u.status === 'ACTIVE' })}>
                      {u.status === 'ACTIVE' ? 'Suspend' : 'Restore'}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {list.data && <Pagination page={list.data.page} totalPages={list.data.totalPages} total={list.data.total} label="Account pages" onPage={setPage} />}
      <ReasonDialog open={Boolean(target)} title={`${target?.suspend ? 'Suspend' : 'Restore'} ${target?.name}?`}
        confirmLabel={target?.suspend ? 'Suspend account' : 'Restore account'} danger={target?.suspend}
        consequence={target?.suspend
          ? <p>All sessions end immediately and the account is hidden socially. Registered seats are kept; waitlist entries are skipped while suspended. The user is emailed.</p>
          : <p>The user can log in again; waitlist entries regain their original order.</p>}
        onClose={() => setTarget(null)}
        onConfirm={async (reason) => { if (target) { await run(() => adminApi.setSuspended(target.id, target.suspend, reason)); list.reload(); } }} />
      {dialog}
    </section>
  );
}

/* ------------------------------------------------------------ events */

function Events() {
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [state, setState] = useState('');
  const [includeDeleted, setIncludeDeleted] = useState(false);
  const [page, setPage] = useState(1);
  const list = useLoader(() => adminApi.events(search, state, includeDeleted, page), [search, state, includeDeleted, page]);
  const { run, dialog } = useReauth();
  const [target, setTarget] = useState<AdminEventRow | null>(null);
  return (
    <section className="card">
      <form className="row wrap" onSubmit={(e) => { e.preventDefault(); setSearch(q); setPage(1); }}>
        <label htmlFor="ev-q" className="sr-only">Title or organization</label>
        <input id="ev-q" type="search" placeholder="Title or organization" value={q} onChange={(e) => setQ(e.target.value)} />
        <label>State{' '}
          <select value={state} onChange={(e) => { setState(e.target.value); setPage(1); }}>
            <option value="">Any</option>
            {Object.entries(STATE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        <label className="checkbox"><input type="checkbox" checked={includeDeleted} onChange={(e) => setIncludeDeleted(e.target.checked)} />Include deleted</label>
        <button className="btn primary" type="submit">Search</button>
      </form>
      {list.loading && <Loading />}
      <ErrorBanner error={list.error} onRetry={list.reload} />
      <div className="table-wrap" role="region" aria-label="Events" tabIndex={0}>
        <table>
          <thead><tr><th scope="col">Title</th><th scope="col">Organization</th><th scope="col">State</th><th scope="col">Start</th><th scope="col">Reg. / Wait.</th><th scope="col">Actions</th></tr></thead>
          <tbody>
            {list.data?.items.map((e) => (
              <tr key={e.id}>
                <td>{e.title}{e.deleted && <> <Badge tone="bad">Deleted</Badge></>}</td>
                <td>{e.organization.name}</td>
                <td>{STATE_LABELS[e.state]}</td>
                <td>{formatKst(e.startAt)}</td>
                <td>{e.registeredCount} / {e.waitlistedCount}</td>
                <td className="row wrap">
                  {!e.deleted && <Link className="btn ghost small-btn" to={`/admin/events/${e.id}/edit`}>Edit</Link>}
                  <Link className="btn ghost small-btn" to={`/admin/events/${e.id}/participants`}>Registrations</Link>
                  {!e.deleted && <button className="btn ghost small-btn danger-text" type="button" onClick={() => setTarget(e)}>Delete</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {list.data && <Pagination page={list.data.page} totalPages={list.data.totalPages} total={list.data.total} label="Event pages" onPage={setPage} />}
      <ReasonDialog open={Boolean(target)} title={`Delete “${target?.title}”?`} confirmLabel="Delete event"
        consequence={<>
          <p>Status: <strong>{target ? STATE_LABELS[target.state] : ''}</strong> · Affected enrollments: <strong>{target ? target.registeredCount + target.waitlistedCount : 0}</strong></p>
          <p>{target && (target.state === 'PUBLISHED' || target.state === 'REGISTRATION_CLOSED')
            ? 'The event is cancelled first: all active enrollments become “Event cancelled”, reminders stop and everyone is emailed.'
            : 'Final enrollment outcomes are preserved.'} Students keep a minimal tombstone in their history.</p>
        </>}
        onClose={() => setTarget(null)}
        onConfirm={async (reason) => { if (target) { await run(() => adminApi.deleteEvent(target.id, reason)); list.reload(); } }} />
      {dialog}
    </section>
  );
}

/* ------------------------------------------------------------ announcements */

function Announcements() {
  const list = useLoader(() => adminApi.announcements(), []);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [preview, setPreview] = useState<null | { recipientCount: number; recipients: string }>(null);
  const [requestKey, setRequestKey] = useState(() => crypto.randomUUID());
  const [error, setError] = useState<unknown>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const { run, dialog } = useReauth();
  return (
    <div className="two-panel">
      <form className="card stack" noValidate onSubmit={async (e) => {
        e.preventDefault(); setError(null); setMessage('');
        try { setPreview(await adminApi.previewAnnouncement(subject, body)); } catch (err) { setError(err); }
      }}>
        <h2 className="h-small">New announcement</h2>
        <Field label="Subject" required error={fieldError(error, 'subject')}>{(p) => <input {...p} maxLength={160} value={subject} onChange={(e) => setSubject(e.target.value)} />}</Field>
        <Field label="Body" required error={fieldError(error, 'body')}>{(p) => <textarea {...p} rows={8} maxLength={5000} value={body} onChange={(e) => setBody(e.target.value)} />}</Field>
        {message && <p className="notice" role="status">{message}</p>}
        <button className="btn primary" type="submit">Preview</button>
      </form>
      <section className="card">
        <h2 className="h-small">Sent announcements</h2>
        <ul className="activity-list">
          {list.data?.items.map((a) => <li key={a.id}><strong>{a.subject}</strong><div className="muted small">{formatKst(a.createdAt)} · {a.recipientCount} recipients · by {a.createdBy}</div></li>)}
        </ul>
      </section>
      <ConfirmDialog open={Boolean(preview)} title="Send this announcement?" confirmLabel="Send" busy={busy} error={error}
        onCancel={() => setPreview(null)}
        onConfirm={async () => {
          setBusy(true); setError(null);
          try {
            const result = await run(() => adminApi.sendAnnouncement(subject, body, requestKey));
            setMessage(`Queued for ${result.recipientCount} recipients.`);
            setPreview(null); setSubject(''); setBody(''); setRequestKey(crypto.randomUUID()); list.reload();
          } catch (err) { setError(err); } finally { setBusy(false); }
        }}>
        <p><strong>Recipients:</strong> {preview?.recipients} — {preview?.recipientCount} accounts. Each receives an individual email.</p>
        <p><strong>Subject:</strong> {subject}</p>
        <div className="pre-wrap preview-box">{body}</div>
      </ConfirmDialog>
      {dialog}
    </div>
  );
}

/* ------------------------------------------------------------ email & audit */

function EmailJobs() {
  const [status, setStatus] = useState('FAILED');
  const [page, setPage] = useState(1);
  const list = useLoader(() => adminApi.emailJobs(status, page), [status, page]);
  return (
    <section className="card">
      <div className="toolbar">
        <h2 className="h-small">Email dispatch</h2>
        <label className="push-right">Status{' '}
          <select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
            {['PENDING', 'SENT', 'FAILED', 'SUPPRESSED', 'DISCARDED'].map((s) => <option key={s}>{s}</option>)}
          </select>
        </label>
      </div>
      <p className="muted small">“Sent” means the email provider accepted the message; it does not prove inbox delivery.</p>
      {list.loading && <Loading />}
      <ErrorBanner error={list.error} onRetry={list.reload} />
      <div className="table-wrap" role="region" aria-label="Email jobs" tabIndex={0}>
        <table>
          <thead><tr><th scope="col">Recipient</th><th scope="col">Kind</th><th scope="col">Subject</th><th scope="col">Attempts</th><th scope="col">Created</th><th scope="col">Last error</th><th scope="col">Action</th></tr></thead>
          <tbody>
            {list.data?.items.map((j) => (
              <tr key={j.id}>
                <td>{j.recipientEmail}</td><td>{j.kind}</td><td>{j.subject}</td><td>{j.attempts}</td><td>{formatKst(j.createdAt)}</td><td>{j.lastError ?? '—'}</td>
                <td>{j.retryable && <button className="btn ghost small-btn" type="button" onClick={async () => { await adminApi.retryEmail(j.id); list.reload(); }}>Retry</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {list.data && <Pagination page={list.data.page} totalPages={list.data.totalPages} total={list.data.total} label="Email pages" onPage={setPage} />}
    </section>
  );
}

function Audit() {
  const [filters, setFilters] = useState({ actor: '', action: '', target: '', from: '', to: '' });
  const [applied, setApplied] = useState(filters);
  const [page, setPage] = useState(1);
  const list = useLoader(() => adminApi.audit({ ...applied, page }), [applied, page]);
  return (
    <section className="card">
      <form className="filters-inline" onSubmit={(e) => { e.preventDefault(); setApplied(filters); setPage(1); }}>
        <Field label="Actor (email or id)">{(p) => <input {...p} value={filters.actor} onChange={(e) => setFilters({ ...filters, actor: e.target.value })} />}</Field>
        <Field label="Action">{(p) => <input {...p} placeholder="e.g. EVENT_DELETE" value={filters.action} onChange={(e) => setFilters({ ...filters, action: e.target.value })} />}</Field>
        <Field label="Target id">{(p) => <input {...p} value={filters.target} onChange={(e) => setFilters({ ...filters, target: e.target.value })} />}</Field>
        <Field label="From (KST)">{(p) => <DateInput control={p} calendarLabel="Choose From date" value={filters.from} onChange={(from) => setFilters({ ...filters, from })} />}</Field>
        <Field label="To (KST)">{(p) => <DateInput control={p} calendarLabel="Choose To date" value={filters.to} onChange={(to) => setFilters({ ...filters, to })} />}</Field>
        <button className="btn primary" type="submit">Search</button>
      </form>
      <p className="muted small">Audit history is read-only.</p>
      {list.loading && <Loading />}
      <ErrorBanner error={list.error} onRetry={list.reload} />
      <div className="table-wrap" role="region" aria-label="Audit records" tabIndex={0}>
        <table>
          <thead><tr><th scope="col">Time</th><th scope="col">Actor</th><th scope="col">Action</th><th scope="col">Target</th><th scope="col">Reason</th></tr></thead>
          <tbody>
            {list.data?.items.map((r) => (
              <tr key={r.id}><td>{formatKst(r.createdAt)}</td><td>{r.actor?.email ?? 'system'}</td><td>{r.action}</td><td>{r.targetType} {r.targetId}</td><td>{r.reason ?? '—'}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
      {list.data && <Pagination page={list.data.page} totalPages={list.data.totalPages} total={list.data.total} label="Audit pages" onPage={setPage} />}
    </section>
  );
}

/* ------------------------------------------------------------ KAIST portal / email sync */

const SOURCE_NAME = { EMAIL: 'KAIST Email', PORTAL: 'KAIST Portal' } as const;

function KaistSync() {
  const status = useLoader(() => kaistSyncApi.status(), []);
  const blocklist = useLoader(() => kaistSyncApi.blocklist(), []);
  const [actionError, setActionError] = useState<unknown>(null);
  const [message, setMessage] = useState('');
  const [pattern, setPattern] = useState('');
  const [note, setNote] = useState('');
  const [blockError, setBlockError] = useState<unknown>(null);
  const running = Boolean(status.data?.running || status.data?.runs.some((r) => r.status === 'RUNNING'));

  // refresh every 5 s while an update is running (login + 2FA takes a minute or two)
  useEffect(() => {
    if (!running) return undefined;
    const timer = setInterval(status.reload, 5000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running]);

  const start = async (source: 'email' | 'portal') => {
    setActionError(null); setMessage('');
    try {
      await kaistSyncApi.start(source);
      setMessage(`${source === 'email' ? 'KAIST Email' : 'KAIST Portal'} update started. This page refreshes automatically.`);
      status.reload();
    } catch (err) { setActionError(err); }
  };

  return (
    <div className="stack">
      <section className="card stack">
        <h2 className="h-small">Manual update</h2>
        <p className="small">
          Logs in to KAIST SSO with the server's KAIST account (including the email 2-factor code), then collects only the items that
          arrived since the last update. It runs automatically every day at 00:00 KST{status.data?.nextScheduledAt ? ` (next: ${formatKst(status.data.nextScheduledAt)})` : ''}.
        </p>
        {status.data && !status.data.configured && (
          <p className="notice" role="alert">The KAIST account is not configured on the server. Set KAIST_ID, KAIST_PASSWORD, OTP_EMAIL and OTP_EMAIL_PASSWORD.</p>
        )}
        {status.data && status.data.configured && !status.data.scheduleEnabled && (
          <p className="muted small">The daily 00:00 update is off on this server (it is on in production, or with KAIST_SYNC_SCHEDULE=on).</p>
        )}
        <div className="row wrap">
          <button className="btn primary" type="button" disabled={running || !status.data?.configured} onClick={() => start('email')}>Update KAIST Email</button>
          <button className="btn primary" type="button" disabled={running || !status.data?.configured} onClick={() => start('portal')}>Update KAIST Portal</button>
          {running && <span className="muted small" role="status">Updating… (about 1–2 minutes)</span>}
        </div>
        {message && <p className="notice" role="status">{message}</p>}
        {Boolean(actionError) && <p className="error" role="alert">{errorMessage(actionError)}</p>}
        {status.data && (
          <p className="muted small">
            Stored: {status.data.itemCounts.PORTAL?.count ?? 0} portal notices · {status.data.itemCounts.EMAIL?.count ?? 0} emails · <Link to="/notices">view as a student</Link>
          </p>
        )}
        <ErrorBanner error={status.error} onRetry={status.reload} />
        <div className="table-wrap" role="region" aria-label="Update history" tabIndex={0}>
          <table>
            <thead><tr><th scope="col">Started</th><th scope="col">Source</th><th scope="col">Trigger</th><th scope="col">Status</th><th scope="col">New</th><th scope="col">Blocked</th><th scope="col">Checked</th><th scope="col">Error</th></tr></thead>
            <tbody>
              {status.data?.runs.length === 0 && <tr><td colSpan={8} className="muted">No updates yet.</td></tr>}
              {status.data?.runs.map((r) => (
                <tr key={r.id}>
                  <td>{formatKst(r.startedAt)}</td>
                  <td>{SOURCE_NAME[r.source]}</td>
                  <td>{r.trigger === 'SCHEDULED' ? 'Daily 00:00' : `Manual${r.startedBy ? ` (${r.startedBy})` : ''}`}</td>
                  <td><Badge tone={r.status === 'SUCCESS' ? 'ok' : r.status === 'RUNNING' ? 'warn' : 'bad'}>{r.status}</Badge></td>
                  <td>{r.added}</td>
                  <td>{r.source === 'EMAIL' ? r.blocked : '—'}</td>
                  <td>{r.scanned}</td>
                  <td className="small">{r.error ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card stack">
        <h2 className="h-small">Email blocklist (never stored)</h2>
        <p className="small">
          An email is skipped when its sender or any recipient — name or address — contains one of these (upper/lower case ignored).
          Only its id is kept so it is not fetched again. Adding a pattern also removes already-stored emails from that sender.
        </p>
        <ErrorBanner error={blocklist.error} onRetry={blocklist.reload} />
        <ul className="people-list">
          {blocklist.data?.builtIn && (
            <li><div className="grow"><strong>{blocklist.data.builtIn}</strong><div className="muted small">Always blocked: the crawling account itself (from KAIST_ID)</div></div></li>
          )}
          {blocklist.data?.items.map((b) => (
            <li key={b.id}>
              <div className="grow"><strong>{b.pattern}</strong>{b.note && <div className="muted small">{b.note}</div>}</div>
              <span className="muted small">{b.createdBy ?? ''}</span>
              <button className="btn ghost small-btn danger-text" type="button" onClick={async () => { await kaistSyncApi.removeBlock(b.id); blocklist.reload(); }}>Remove</button>
            </li>
          ))}
        </ul>
        <form className="filters-inline" noValidate onSubmit={async (e) => {
          e.preventDefault(); setBlockError(null);
          try {
            const result = await kaistSyncApi.addBlock(pattern, note);
            setPattern(''); setNote(''); blocklist.reload(); status.reload();
            if (result.removedItems) setMessage(`Pattern added; ${result.removedItems} stored email(s) removed.`);
          } catch (err) { setBlockError(err); }
        }}>
          <Field label="Address or name" required error={fieldError(blockError, 'pattern')}>
            {(p) => <input {...p} value={pattern} maxLength={254} onChange={(e) => setPattern(e.target.value)} placeholder="e.g. someone@kaist.ac.kr or Members Plrg" />}
          </Field>
          <Field label="Note (optional)">
            {(p) => <input {...p} value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />}
          </Field>
          <button className="btn primary" type="submit" disabled={!pattern.trim()}>Add to blocklist</button>
        </form>
      </section>
    </div>
  );
}

/** Administrative workspace (SRS 3.1.8). No reports queue exists (REQ-ADMIN-18). */
export default function AdminPage() {
  const { section = 'organizations' } = useParams();
  const views: Record<string, ReactNode> = {
    organizations: <Organizations />, applications: <Applications />, assignments: <Assignments />, users: <Users />,
    events: <Events />, announcements: <Announcements />, email: <EmailJobs />, kaist: <KaistSync />, audit: <Audit />,
  };
  return (
    <Layout>
      <h1>Administrative workspace</h1>
      <nav className="subnav" aria-label="Administration sections">
        {SECTIONS.map(([id, label]) => <NavLink key={id} to={`/admin/${id}`}>{label}</NavLink>)}
      </nav>
      {views[section] ?? <p>Unknown section.</p>}
    </Layout>
  );
}
