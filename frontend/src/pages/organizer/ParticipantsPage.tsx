import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ApiError } from '../../api/client';
import { hostApi, type HostScope } from '../../api/endpoints';
import Layout from '../../components/Layout';
import { Badge, ErrorBanner, Loading, Pagination, useLoader } from '../../components/ui';
import { formatKst, formatKstRange } from '../../lib/format';
import { ENROLLMENT_LABELS, STATE_LABELS } from '../../lib/labels';

const TABS = [
  { id: 'REGISTERED', label: 'Registered' },
  { id: 'WAITLISTED', label: 'Waitlisted' },
  { id: 'CANCELLED', label: 'Cancelled' },
] as const;

/**
 * Read-only participant lists with answers (REQ-HOST-01..09). There is intentionally no
 * add/remove control (BR-09).
 */
export default function ParticipantsPage({ scope = 'organizer' }: { scope?: HostScope }) {
  const { eventId = '' } = useParams();
  const [tab, setTab] = useState<(typeof TABS)[number]['id']>('REGISTERED');
  const [page, setPage] = useState(1);
  const { data, error, loading, reload } = useLoader(() => hostApi(scope).participants(eventId, tab, page), [eventId, tab, page]);
  const questions = data ? [...new Map(data.items.flatMap((p) => p.answers).map((a) => [a.questionId, a.label])).entries()] : [];

  return (
    <Layout>
      <p><Link to={scope === 'admin' ? '/admin/events' : '/organizer'}>← Back</Link></p>
      {data && (
        <>
          <h1>{data.event.title}</h1>
          <p className="muted">{data.event.organization.name} · {formatKstRange(data.event.startAt, data.event.endAt)} · <Badge tone="info">{STATE_LABELS[data.event.state]}</Badge></p>
          <p>{data.event.registeredCount} registered · {data.event.waitlistedCount} waitlisted · {data.event.unlimited ? 'Unlimited capacity' : `capacity ${data.event.capacity ?? '—'}`}</p>
          {(data.event.state === 'COMPLETED' || data.event.state === 'CANCELLED') && (
            <p className="notice">Read-only snapshot. Outcomes reflect final enrollment status, not verified attendance.</p>
          )}
        </>
      )}
      <div className="tabs" role="tablist" aria-label="Participant lists">
        {TABS.map((t) => (
          <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} className={`tab-button${tab === t.id ? ' active' : ''}`}
            onClick={() => { setTab(t.id); setPage(1); }}>{t.label}</button>
        ))}
      </div>
      {loading && <Loading label="Loading participants…" />}
      {!loading && Boolean(error) && (error instanceof ApiError && [403, 404].includes(error.status)
        ? <p className="notice" role="alert">{error.status === 403 ? error.message : 'You do not have access to this participant list.'}</p>
        : <ErrorBanner error={error} onRetry={reload} />)}
      {!loading && data && (
        data.items.length === 0 ? <p className="empty-state">No {tab.toLowerCase()} participants.</p> : (
          <div className="table-wrap" role="region" aria-label={`${tab.toLowerCase()} participants table`} tabIndex={0}>
            <table>
              <thead>
                <tr>
                  {tab === 'WAITLISTED' && <th scope="col">Position</th>}
                  <th scope="col">Name</th>
                  <th scope="col">KAIST email</th>
                  <th scope="col">Status</th>
                  <th scope="col">{tab === 'REGISTERED' ? 'Registered at' : tab === 'WAITLISTED' ? 'Joined waitlist' : 'Cancelled at'}</th>
                  <th scope="col">Visibility</th>
                  {questions.map(([id, label]) => <th key={id} scope="col">{label}</th>)}
                </tr>
              </thead>
              <tbody>
                {data.items.map((p) => (
                  <tr key={p.enrollmentId}>
                    {tab === 'WAITLISTED' && <td>{p.waitlistPosition}</td>}
                    <td>{p.name}{p.accountStatus !== 'ACTIVE' && <span className="muted small"> (suspended)</span>}</td>
                    <td>{p.email}</td>
                    <td>{ENROLLMENT_LABELS[p.status]}{p.promotedAt ? ' (promoted)' : ''}</td>
                    <td>{formatKst(tab === 'REGISTERED' ? p.registeredAt : tab === 'WAITLISTED' ? p.enqueuedAt : p.cancelledAt)}</td>
                    <td>{p.socialNote}</td>
                    {questions.map(([id]) => <td key={id}>{p.answers.find((a) => a.questionId === id)?.value ?? '—'}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}
      {data && <Pagination page={data.page} totalPages={data.totalPages} total={data.total} label="Participant pages" onPage={setPage} />}
    </Layout>
  );
}
