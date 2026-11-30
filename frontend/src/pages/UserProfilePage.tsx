import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ApiError, errorMessage } from '../api/client';
import { socialApi } from '../api/endpoints';
import Layout from '../components/Layout';
import { Avatar, ConfirmDialog, ErrorBanner, Loading, useLoader } from '../components/ui';
import { formatKstRange } from '../lib/format';

export default function UserProfilePage() {
  const { userId = '' } = useParams();
  const { data, error, loading, reload } = useLoader(() => socialApi.profile(userId), [userId]);
  const [actionError, setActionError] = useState('');
  const [confirm, setConfirm] = useState<null | 'unfriend' | 'block'>(null);
  const [busy, setBusy] = useState(false);

  const act = async (fn: () => Promise<unknown>) => {
    setActionError('');
    setBusy(true);
    try { await fn(); reload(); } catch (err) { setActionError(errorMessage(err)); } finally { setBusy(false); }
  };

  return (
    <Layout>
      {loading && <Loading />}
      {!loading && Boolean(error) && (error instanceof ApiError && error.status === 404
        ? <div className="notice" role="alert">This profile is not available.</div>
        : <ErrorBanner error={error} onRetry={reload} />)}
      {data && !loading && (
        <div className="two-panel">
          <section className="card profile-card">
            <div className="row">
              <Avatar url={data.pictureUrl} name={data.name} size={72} />
              <div>
                <h1>{data.name}</h1>
                <p className="muted">{data.email}</p>
                {data.department && <p className="small">{data.department.name}</p>}
              </div>
            </div>
            {data.bio && <p className="pre-wrap">{data.bio}</p>}
            {data.relationship !== 'SELF' && <p className="muted small">{data.mutualFriendCount} mutual friend{data.mutualFriendCount === 1 ? '' : 's'}</p>}
            {actionError && <p className="error" role="alert">{actionError}</p>}
            <div className="row wrap">
              {data.relationship === 'NONE' && <button className="btn primary" disabled={busy} type="button" onClick={() => act(() => socialApi.sendRequest(data.id))}>Add friend</button>}
              {data.relationship === 'REQUEST_SENT' && data.requestId && <button className="btn ghost" disabled={busy} type="button" onClick={() => act(() => socialApi.respond(data.requestId!, 'withdraw'))}>Withdraw request</button>}
              {data.relationship === 'REQUEST_RECEIVED' && data.requestId && (
                <>
                  <button className="btn primary" disabled={busy} type="button" onClick={() => act(() => socialApi.respond(data.requestId!, 'accept'))}>Accept request</button>
                  <button className="btn ghost" disabled={busy} type="button" onClick={() => act(() => socialApi.respond(data.requestId!, 'reject'))}>Reject</button>
                </>
              )}
              {data.relationship === 'FRIEND' && <button className="btn ghost" type="button" onClick={() => setConfirm('unfriend')}>Unfriend</button>}
              {data.relationship !== 'SELF' && <button className="btn ghost danger-text" type="button" onClick={() => setConfirm('block')}>Block</button>}
              {data.relationship === 'SELF' && <Link className="btn ghost" to="/profile">Edit profile</Link>}
            </div>
          </section>
          <div className="stack">
            <section className="card">
              <h2 className="h-small">Public upcoming registrations</h2>
              {data.relationship !== 'FRIEND' && data.relationship !== 'SELF'
                ? <p className="muted small">Only accepted friends can see event activity.</p>
                : data.publicUpcomingRegistrations.length === 0
                  ? <p className="muted small">No public upcoming registrations.</p>
                  : (
                    <ul className="activity-list">
                      {data.publicUpcomingRegistrations.map((r) => (
                        <li key={r.eventId}><Link to={`/events/${r.eventId}`}>{r.title}</Link><div className="muted small">{r.organizationName} · {formatKstRange(r.startAt, r.endAt)}</div></li>
                      ))}
                    </ul>
                  )}
            </section>
            <section className="card">
              <h2 className="h-small">Friends ({data.friends.length})</h2>
              <ul className="people">
                {data.friends.map((f) => <li key={f.id}><Avatar url={f.pictureUrl} name={f.name} size={28} /> <Link to={`/users/${f.id}`}>{f.name}</Link></li>)}
              </ul>
            </section>
          </div>
          <ConfirmDialog
            open={Boolean(confirm)}
            title={confirm === 'block' ? `Block ${data.name}?` : `Unfriend ${data.name}?`}
            confirmLabel={confirm === 'block' ? 'Block' : 'Unfriend'}
            danger
            busy={busy}
            onCancel={() => setConfirm(null)}
            onConfirm={() => act(async () => {
              if (confirm === 'block') await socialApi.block(data.id);
              else await socialApi.unfriend(data.id);
              setConfirm(null);
            })}
          >
            {confirm === 'block'
              ? <p>Blocking removes your friendship and pending requests. Neither of you will see the other&apos;s profile or event activity.</p>
              : <p>You will stop seeing each other&apos;s Public registrations.</p>}
          </ConfirmDialog>
        </div>
      )}
    </Layout>
  );
}
