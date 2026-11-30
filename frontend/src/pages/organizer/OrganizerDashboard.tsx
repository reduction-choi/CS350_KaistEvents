import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ApiError } from '../../api/client';
import { hostApi, organizerApi } from '../../api/endpoints';
import { useSession } from '../../auth/SessionContext';
import Layout from '../../components/Layout';
import { Badge, ConfirmDialog, ErrorBanner, Field, Loading, useLoader } from '../../components/ui';
import { formatKstRange } from '../../lib/format';
import { STATE_LABELS } from '../../lib/labels';
import type { EventState, HostEventRow } from '../../types/api';

const GROUPS: EventState[] = ['DRAFT', 'PUBLISHED', 'REGISTRATION_CLOSED', 'COMPLETED', 'CANCELLED'];

/** Organizer dashboard grouped by organization and lifecycle status (SRS 3.1.7). */
export default function OrganizerDashboard() {
  const { me } = useSession();
  const [params, setParams] = useSearchParams();
  const assignments = me?.organizerAssignments ?? [];
  const orgId = params.get('org') ?? assignments[0]?.organization.id ?? '';
  const assignment = assignments.find((a) => a.organization.id === orgId);
  const suspended = assignment?.status === 'SUSPENDED';
  const { data, error, loading, reload } = useLoader(
    () => (orgId && !suspended ? organizerApi.events(orgId) : Promise.resolve({ items: [] as HostEventRow[] })),
    [orgId, suspended],
  );
  const [target, setTarget] = useState<null | { kind: 'cancel' | 'delete'; event: HostEventRow }>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<unknown>(null);

  useEffect(() => { setReason(''); setActionError(null); }, [target]);

  return (
    <Layout>
      <div className="toolbar">
        <h1>Organizer dashboard</h1>
        {assignment && !suspended && assignment.organization.active && (
          <Link className="btn primary push-right" to={`/organizer/events/new?org=${orgId}`}>+ New event</Link>
        )}
      </div>
      <Field label="Organization">
        {(p) => (
          <select {...p} value={orgId} onChange={(e) => setParams({ org: e.target.value })}>
            {assignments.map((a) => (
              <option key={a.organization.id} value={a.organization.id}>
                {a.organization.name}{a.status === 'SUSPENDED' ? ' (access suspended)' : ''}{!a.organization.active ? ' (inactive)' : ''}
              </option>
            ))}
          </select>
        )}
      </Field>
      {suspended && <p className="notice" role="alert">Your organizer access for this organization is suspended. Event editing and participant lists are unavailable. Your student account is unaffected.</p>}
      {assignment && !assignment.organization.active && <p className="notice">This organization is inactive: existing events are kept, but new events cannot be published.</p>}
      {loading && <Loading label="Loading events…" />}
      {!loading && Boolean(error) && (error instanceof ApiError && error.code === 'ASSIGNMENT_SUSPENDED'
        ? <p className="notice" role="alert">{error.message}</p>
        : <ErrorBanner error={error} onRetry={reload} />)}
      {!loading && data && !suspended && GROUPS.map((state) => {
        const rows = data.items.filter((e) => e.state === state);
        if (!rows.length) return null;
        return (
          <section key={state} className="stack" aria-labelledby={`group-${state}`}>
            <h2 id={`group-${state}`} className="h-small">{STATE_LABELS[state]} ({rows.length})</h2>
            {rows.map((e) => (
              <article key={e.id} className="card host-row">
                <div className="grow">
                  <h3 className="h-tiny">{e.title} {e.deleted && <Badge tone="bad">Deleted by Admin</Badge>}</h3>
                  <p className="muted small">{e.startAt ? formatKstRange(e.startAt, e.endAt) : 'No schedule yet'}{e.location ? ` · ${e.location}` : ''}</p>
                  <p className="small">{e.registeredCount} registered · {e.waitlistedCount} waitlisted · {e.unlimited ? 'Unlimited capacity' : `capacity ${e.capacity ?? '—'}`}</p>
                </div>
                <div className="row wrap">
                  {!e.deleted && <Link className="btn ghost small-btn" to={`/organizer/events/${e.id}/edit`}>{state === 'COMPLETED' || state === 'CANCELLED' ? 'View' : 'Edit details'}</Link>}
                  {state !== 'DRAFT' && <Link className="btn ghost small-btn" to={`/organizer/events/${e.id}/participants`}>View registrations</Link>}
                  {(state === 'PUBLISHED' || state === 'REGISTRATION_CLOSED') && !e.deleted && (
                    <button className="btn ghost small-btn danger-text" type="button" onClick={() => setTarget({ kind: 'cancel', event: e })}>Cancel event</button>
                  )}
                  {state === 'DRAFT' && <button className="btn ghost small-btn danger-text" type="button" onClick={() => setTarget({ kind: 'delete', event: e })}>Delete draft</button>}
                </div>
              </article>
            ))}
          </section>
        );
      })}
      {!loading && data?.items.length === 0 && !suspended && <p className="empty-state">No events yet. Create your first event.</p>}

      <ConfirmDialog
        open={Boolean(target)}
        title={target?.kind === 'cancel' ? `Cancel “${target.event.title}”?` : `Delete draft “${target?.event.title}”?`}
        confirmLabel={target?.kind === 'cancel' ? 'Cancel event' : 'Delete draft'}
        danger
        busy={busy}
        error={actionError}
        confirmDisabled={target?.kind === 'cancel' && !reason.trim()}
        onCancel={() => setTarget(null)}
        onConfirm={async () => {
          if (!target) return;
          setBusy(true);
          try {
            if (target.kind === 'cancel') await hostApi('organizer').cancel(target.event.id, reason);
            else await organizerApi.deleteDraft(target.event.id);
            setTarget(null);
            reload();
          } catch (err) { setActionError(err); } finally { setBusy(false); }
        }}
      >
        {target?.kind === 'cancel' ? (
          <>
            <p>This is final. {target.event.registeredCount + target.event.waitlistedCount} registered and waitlisted students will be marked “Event cancelled” and emailed. Reminders stop and the event leaves Discover.</p>
            <Field label="Reason (shown to participants)" required>
              {(p) => <textarea {...p} rows={3} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} />}
            </Field>
          </>
        ) : <p>The draft has no participants and will be removed from your dashboard.</p>}
      </ConfirmDialog>
    </Layout>
  );
}
