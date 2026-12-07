import { useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { errorMessage } from '../api/client';
import { feedApi } from '../api/endpoints';
import Layout from '../components/Layout';
import { Badge, ErrorBanner, Loading, Pagination, fieldError, useLoader } from '../components/ui';
import { formatKst } from '../lib/format';
import type { FeedItem, FeedPreferences } from '../types/api';

const TABS = [
  { id: '', label: 'All' },
  { id: 'PORTAL', label: 'Portal notices' },
  { id: 'EMAIL', label: 'KAIST email' },
] as const;

export const SOURCE_LABEL = { PORTAL: 'Portal notice', EMAIL: 'KAIST email' } as const;

/** Keyword chips editor for the personal whitelist / blacklist. */
function KeywordList({ label, hint, values, onChange, error }: {
  label: string; hint: string; values: string[]; onChange: (next: string[]) => void; error?: string;
}) {
  const [draft, setDraft] = useState('');
  const add = (e: FormEvent) => {
    e.preventDefault();
    const word = draft.trim();
    if (!word) return;
    if (!values.some((v) => v.toLowerCase() === word.toLowerCase())) onChange([...values, word]);
    setDraft('');
  };
  const inputId = `kw-${label.replace(/\W+/g, '-').toLowerCase()}`;
  return (
    <div className="field">
      <label htmlFor={inputId}>{label}</label>
      <p className="muted small hint">{hint}</p>
      <ul className="chips" aria-label={`${label} keywords`}>
        {values.length === 0 && <li className="muted small">None</li>}
        {values.map((v) => (
          <li key={v} className="chip">
            {v}
            <button type="button" className="chip-remove" aria-label={`Remove ${v}`} onClick={() => onChange(values.filter((x) => x !== v))}>×</button>
          </li>
        ))}
      </ul>
      <form className="row" onSubmit={add}>
        <input id={inputId} value={draft} maxLength={50} onChange={(e) => setDraft(e.target.value)} placeholder="Add a keyword" />
        <button className="btn ghost small-btn" type="submit">Add</button>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}

function FilterPanel({ onSaved }: { onSaved: () => void }) {
  const [prefs, setPrefs] = useState<FeedPreferences | null>(null);
  const [saved, setSaved] = useState<FeedPreferences | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    feedApi.preferences().then((p) => { setPrefs(p); setSaved(p); }).catch(setError);
  }, []);
  if (!prefs) return error ? <ErrorBanner error={error} /> : <Loading />;
  const dirty = JSON.stringify(prefs) !== JSON.stringify(saved);

  return (
    <section className="card stack" aria-labelledby="filters-h">
      <h2 id="filters-h" className="h-small">My keyword filters</h2>
      <KeywordList
        label="Show only items containing"
        hint="Whitelist. If you add keywords, only items mentioning at least one of them are shown. Leave empty to show everything."
        values={prefs.includeKeywords}
        onChange={(includeKeywords) => { setPrefs({ ...prefs, includeKeywords }); setMessage(''); }}
        error={fieldError(error, 'includeKeywords')}
      />
      <KeywordList
        label="Hide items containing"
        hint="Blacklist. Items mentioning any of these are hidden. The blacklist wins over the whitelist."
        values={prefs.excludeKeywords}
        onChange={(excludeKeywords) => { setPrefs({ ...prefs, excludeKeywords }); setMessage(''); }}
        error={fieldError(error, 'excludeKeywords')}
      />
      <p className="muted small">Keywords match the title, text, sender, board and department, ignoring upper/lower case. They only affect what you see.</p>
      {message && <p className="notice" role="status">{message}</p>}
      <div>
        <button className="btn primary" type="button" disabled={!dirty || busy} onClick={async () => {
          setBusy(true); setError(null);
          try {
            const next = await feedApi.savePreferences(prefs);
            setPrefs(next); setSaved(next); setMessage('Filters saved.'); onSaved();
          } catch (err) { setError(err); setMessage(errorMessage(err)); } finally { setBusy(false); }
        }}>{busy ? 'Saving…' : 'Save filters'}</button>
      </div>
    </section>
  );
}

function FeedRow({ item }: { item: FeedItem }) {
  const meta = item.source === 'PORTAL'
    ? [item.boardName, item.department, item.senderName].filter(Boolean).join(' · ')
    : [item.senderName || item.senderEmail, item.recipientCount ? `to ${item.recipientCount} recipient${item.recipientCount === 1 ? '' : 's'}` : null].filter(Boolean).join(' · ');
  const title = item.source === 'PORTAL' && item.url
    ? <a href={item.url} target="_blank" rel="noopener noreferrer">{item.title}<span className="sr-only"> (opens the KAIST portal in a new tab)</span></a>
    : <Link to={`/notices/${item.id}`}>{item.title}</Link>;
  return (
    <article className={`card feed-item feed-${item.source.toLowerCase()}`}>
      <div className="row wrap">
        <Badge tone={item.source === 'PORTAL' ? 'info' : 'warn'}>{SOURCE_LABEL[item.source]}</Badge>
        {item.pinned && <Badge tone="muted">Pinned</Badge>}
        <span className="muted small">{formatKst(item.postedAt)}</span>
      </div>
      <h3 className="feed-title">{title}</h3>
      {meta && <p className="muted small">{meta}</p>}
      {item.snippet && <p className="small feed-snippet">{item.snippet}</p>}
      {item.attachmentCount > 0 && <p className="muted small">{item.attachmentCount} attachment{item.attachmentCount === 1 ? '' : 's'}</p>}
    </article>
  );
}

/**
 * KAIST portal notices and KAIST mailing-list emails, kept apart from KAIST Events' own
 * events (Discover). Updated by Admins and every day at 00:00 KST.
 */
export default function NoticesPage() {
  const [params, setParams] = useSearchParams();
  const source = params.get('source') ?? '';
  const q = params.get('q') ?? '';
  const all = params.get('all') === 'true';
  const page = Number(params.get('page') ?? 1) || 1;
  const [search, setSearch] = useState(q);
  const [showFilters, setShowFilters] = useState(false);
  const { data, error, loading, reload } = useLoader(() => feedApi.list({ source, q, all, page }), [source, q, all, page]);

  const setParam = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(changes)) { if (v) next.set(k, v); else next.delete(k); }
    if (!('page' in changes)) next.delete('page');
    setParams(next);
  };

  return (
    <Layout>
      <h1>KAIST notices</h1>
      <p className="muted">
        Announcements collected from the <strong>KAIST portal notice board</strong> and <strong>KAIST mailing-list emails</strong>.
        These are not KAIST Events listings — registration happens on the original site. Events you can register for here are in <Link to="/discover">Discover</Link>.
      </p>

      <div className="tabs" role="tablist" aria-label="Notice sources">
        {TABS.map((t) => (
          <button key={t.id || 'all'} type="button" role="tab" aria-selected={source === t.id} className={`tab-button${source === t.id ? ' active' : ''}`}
            onClick={() => setParam({ source: t.id || null })}>{t.label}</button>
        ))}
      </div>

      <div className="row wrap toolbar-actions">
        <form className="row grow" onSubmit={(e) => { e.preventDefault(); setParam({ q: search.trim() || null }); }}>
          <label htmlFor="notice-search" className="sr-only">Search notices</label>
          <input id="notice-search" type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search titles and text" />
          <button className="btn primary" type="submit">Search</button>
        </form>
        <label className="checkbox"><input type="checkbox" checked={all} onChange={(e) => setParam({ all: e.target.checked ? 'true' : null })} />Ignore my filters</label>
        <button className="btn ghost" type="button" aria-expanded={showFilters} onClick={() => setShowFilters((v) => !v)}>
          {showFilters ? 'Hide my filters' : 'My keyword filters'}
        </button>
      </div>

      {showFilters && <FilterPanel onSaved={reload} />}

      <section aria-live="polite" aria-busy={loading} className="stack">
        {loading && <Loading label="Loading notices…" />}
        {!loading && Boolean(error) && <ErrorBanner error={error} onRetry={reload} />}
        {!loading && data && (
          <>
            <p className="muted small">
              {data.total} item{data.total === 1 ? '' : 's'}{data.filtersApplied ? ' · your keyword filters are applied' : ''}
            </p>
            {data.items.length === 0 && (
              <div className="empty-state">
                <p>{data.filtersApplied ? 'Nothing matches your keyword filters.' : 'No notices have been collected yet.'}</p>
                {data.filtersApplied && <button className="btn ghost" type="button" onClick={() => setParam({ all: 'true' })}>Show everything</button>}
              </div>
            )}
            {data.items.map((item) => <FeedRow key={item.id} item={item} />)}
            <Pagination page={data.page} totalPages={data.totalPages} total={data.total} label="Notice pages" onPage={(p) => setParam({ page: String(p) })} />
          </>
        )}
      </section>
    </Layout>
  );
}
