import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { errorMessage } from '../api/client';
import { socialApi } from '../api/endpoints';
import Layout from '../components/Layout';
import { Avatar, ConfirmDialog, ErrorBanner, Loading, Pagination, useLoader } from '../components/ui';
import { formatKstRange } from '../lib/format';
import type { Paged, UserSearchItem } from '../types/api';

const RELATION_TEXT = { SELF: 'You', FRIEND: 'Friend', REQUEST_SENT: 'Request sent', REQUEST_RECEIVED: 'Wants to be friends', NONE: '' } as const;

export default function FriendsPage() {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Paged<UserSearchItem> | null>(null);
  const [searchError, setSearchError] = useState<unknown>(null);
  const [actionError, setActionError] = useState('');
  const [confirm, setConfirm] = useState<null | { kind: 'unfriend' | 'block'; id: string; name: string }>(null);
  const [busy, setBusy] = useState(false);

  const requests = useLoader(() => socialApi.requests(), []);
  const friends = useLoader(() => socialApi.friends(), []);
  const activity = useLoader(() => socialApi.activity(), []);
  const blocks = useLoader(() => socialApi.blocks(), []);
  const reloadAll = () => { requests.reload(); friends.reload(); activity.reload(); blocks.reload(); };

  const search = async (page = 1) => {
    setSearchError(null);
    try { setResults(await socialApi.search(query, page)); } catch (err) { setSearchError(err); }
  };

  const act = async (fn: () => Promise<unknown>) => {
    setActionError('');
    try {
      await fn();
      reloadAll();
      if (results) await search(results.page);
    } catch (err) {
      setActionError(errorMessage(err));
    }
  };

  return (
    <Layout>
      <h1>Friends</h1>
      {actionError && <p className="error" role="alert">{actionError}</p>}
      <div className="two-panel">
        <div className="stack">
          <section className="card" aria-labelledby="search-h">
            <h2 id="search-h" className="h-small">Search students by name</h2>
            <form className="row" onSubmit={(e: FormEvent) => { e.preventDefault(); search(1); }}>
              <label htmlFor="student-search" className="sr-only">Student name</label>
              <input id="student-search" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Name" />
              <button className="btn primary" type="submit" disabled={!query.trim()}>Search</button>
            </form>
            <ErrorBanner error={searchError} />
            {results && (
              <>
                {results.items.length === 0 && <p className="muted">No students found.</p>}
                <ul className="people-list">
                  {results.items.map((u) => (
                    <li key={u.id}>
                      <Avatar url={u.pictureUrl} name={u.name} />
                      <div className="grow"><Link to={`/users/${u.id}`}>{u.name}</Link><div className="muted small">{u.email}</div></div>
                      <span className="muted small">{RELATION_TEXT[u.relationship]}</span>
                      {u.relationship === 'NONE' && <button className="btn ghost small-btn" type="button" onClick={() => act(() => socialApi.sendRequest(u.id))}>Add friend</button>}
                      {u.relationship === 'REQUEST_RECEIVED' && u.requestId && <button className="btn primary small-btn" type="button" onClick={() => act(() => socialApi.respond(u.requestId!, 'accept'))}>Accept</button>}
                    </li>
                  ))}
                </ul>
                <Pagination page={results.page} totalPages={results.totalPages} total={results.total} label="Search result pages" onPage={search} />
              </>
            )}
          </section>

          <section className="card" aria-labelledby="req-h">
            <h2 id="req-h" className="h-small">Friend requests</h2>
            {requests.loading && <Loading />}
            <ErrorBanner error={requests.error} onRetry={requests.reload} />
            {requests.data && (
              <>
                <h3 className="h-tiny">Received</h3>
                {requests.data.incoming.length === 0 && <p className="muted small">No pending requests.</p>}
                <ul className="people-list">
                  {requests.data.incoming.map((r) => (
                    <li key={r.id}>
                      <Avatar url={r.user.pictureUrl} name={r.user.name} />
                      <div className="grow"><Link to={`/users/${r.user.id}`}>{r.user.name}</Link><div className="muted small">{r.user.email}</div></div>
                      <button className="btn primary small-btn" type="button" onClick={() => act(() => socialApi.respond(r.id, 'accept'))}>Accept</button>
                      <button className="btn ghost small-btn" type="button" onClick={() => act(() => socialApi.respond(r.id, 'reject'))}>Reject</button>
                    </li>
                  ))}
                </ul>
                <h3 className="h-tiny">Sent</h3>
                {requests.data.outgoing.length === 0 && <p className="muted small">No sent requests.</p>}
                <ul className="people-list">
                  {requests.data.outgoing.map((r) => (
                    <li key={r.id}>
                      <Avatar url={r.user.pictureUrl} name={r.user.name} />
                      <div className="grow"><Link to={`/users/${r.user.id}`}>{r.user.name}</Link></div>
                      <button className="btn ghost small-btn" type="button" onClick={() => act(() => socialApi.respond(r.id, 'withdraw'))}>Withdraw</button>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>

          <section className="card" aria-labelledby="friends-h">
            <h2 id="friends-h" className="h-small">Your friends</h2>
            {friends.loading && <Loading />}
            <ErrorBanner error={friends.error} onRetry={friends.reload} />
            {friends.data?.items.length === 0 && <p className="muted small">No friends yet. Search for classmates above.</p>}
            <ul className="people-list">
              {friends.data?.items.map((f) => (
                <li key={f.id}>
                  <Avatar url={f.pictureUrl} name={f.name} />
                  <div className="grow"><Link to={`/users/${f.id}`}>{f.name}</Link><div className="muted small">{f.email}</div></div>
                  <button className="btn ghost small-btn" type="button" onClick={() => setConfirm({ kind: 'unfriend', id: f.id, name: f.name })}>Unfriend</button>
                  <button className="btn ghost small-btn danger-text" type="button" onClick={() => setConfirm({ kind: 'block', id: f.id, name: f.name })}>Block</button>
                </li>
              ))}
            </ul>
          </section>
        </div>

        <div className="stack">
          <section className="card" aria-labelledby="activity-h">
            <h2 id="activity-h" className="h-small">Friends activity</h2>
            <p className="muted small">Upcoming events your accepted friends registered for and shared as Public. Private enrollments never appear.</p>
            {activity.loading && <Loading />}
            <ErrorBanner error={activity.error} onRetry={activity.reload} />
            {activity.data?.items.length === 0 && <p className="muted small">Nothing to show yet.</p>}
            <ul className="activity-list">
              {activity.data?.items.map((a) => (
                <li key={`${a.friend.id}-${a.event.id}`}>
                  <strong>{a.friend.name}</strong> is going to <Link to={`/events/${a.event.id}`}>{a.event.title}</Link>
                  <div className="muted small">{a.event.organizationName} · {formatKstRange(a.event.startAt, a.event.endAt)}</div>
                </li>
              ))}
            </ul>
          </section>
          <section className="card" aria-labelledby="blocks-h">
            <h2 id="blocks-h" className="h-small">Blocked accounts</h2>
            <p className="muted small">Only you can see this list. Unblocking does not restore a previous friendship.</p>
            {blocks.data?.items.length === 0 && <p className="muted small">You have not blocked anyone.</p>}
            <ul className="people-list">
              {blocks.data?.items.map((b) => (
                <li key={b.id}>
                  <div className="grow">{b.name}<div className="muted small">{b.email}</div></div>
                  <button className="btn ghost small-btn" type="button" onClick={() => act(() => socialApi.unblock(b.id))}>Unblock</button>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(confirm)}
        title={confirm?.kind === 'block' ? `Block ${confirm?.name}?` : `Unfriend ${confirm?.name}?`}
        confirmLabel={confirm?.kind === 'block' ? 'Block' : 'Unfriend'}
        danger
        busy={busy}
        onCancel={() => setConfirm(null)}
        onConfirm={async () => {
          if (!confirm) return;
          setBusy(true);
          await act(() => (confirm.kind === 'block' ? socialApi.block(confirm.id) : socialApi.unfriend(confirm.id)));
          setBusy(false);
          setConfirm(null);
        }}
      >
        {confirm?.kind === 'block'
          ? <p>You will no longer see each other&apos;s profiles or event activity, your friendship and pending requests will be removed, and neither of you can send friend requests.</p>
          : <p>You will stop seeing each other&apos;s Public registrations. You can send a new request later.</p>}
      </ConfirmDialog>
    </Layout>
  );
}
