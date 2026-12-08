import { useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { eventsApi, metaApi, type DiscoverQuery } from '../api/endpoints';
import Layout from '../components/Layout';
import { Badge, DateInput, ErrorBanner, EventBanner, Field, Loading, Pagination, fieldError, useLoader } from '../components/ui';
import { formatKstRange } from '../lib/format';
import { AVAILABILITY_LABELS, CATEGORY_LABELS, LANGUAGE_LABELS, MODE_LABELS, languageText, seatsText } from '../lib/labels';
import type { Category, EventCard, Language, Organization } from '../types/api';

const CATEGORIES = Object.keys(CATEGORY_LABELS) as Category[];
const LANGUAGES = (Object.keys(LANGUAGE_LABELS) as Language[]).filter((l) => l !== 'ENGLISH_KOREAN');

/** Filters live in the URL so they survive returning from a detail page (REQ-DISC-13). */
function readQuery(params: URLSearchParams): DiscoverQuery {
  const list = (key: string) => (params.get(key) ? params.get(key)!.split(',') : []);
  return {
    q: params.get('q') ?? '',
    from: params.get('from') ?? '',
    to: params.get('to') ?? '',
    category: list('category'),
    language: list('language'),
    organizationId: params.get('organizationId') ?? '',
    departmentId: params.get('departmentId') ?? '',
    location: params.get('location') ?? '',
    freeOnly: params.get('freeOnly') === 'true',
    page: Number(params.get('page') ?? 1) || 1,
  };
}

function writeQuery(query: DiscoverQuery) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (Array.isArray(value)) { if (value.length) params.set(key, value.join(',')); }
    else if (value !== undefined && value !== '' && value !== false && !(key === 'page' && value === 1)) params.set(key, String(value));
  }
  return params;
}

function availabilityTone(card: EventCard) {
  return card.availability === 'OPEN' ? 'ok' : card.availability === 'FULL' ? 'warn' : 'muted';
}

export function EventCardView({ card }: { card: EventCard }) {
  return (
    <article className="card event-card">
      <EventBanner className="event-image" url={card.imageUrl} alt={card.imageAlt} title={card.title} caption={CATEGORY_LABELS[card.category]} />
      <div className="event-card-body">
        <span className="organizer">{card.organization.name}</span>
        <h3><Link to={`/events/${card.id}`}>{card.title}</Link></h3>
        <ul className="meta">
          <li><span className="sr-only">When: </span>{formatKstRange(card.startAt, card.endAt)}</li>
          <li>{CATEGORY_LABELS[card.category]} · {languageText(card.language, card.languageLabel)} · {MODE_LABELS[card.mode]}</li>
          {card.location && card.location !== MODE_LABELS[card.mode] && <li><span className="sr-only">Where: </span>{card.location}</li>}
          <li>{seatsText(card)}</li>
        </ul>
        <Badge tone={availabilityTone(card)}>{AVAILABILITY_LABELS[card.availability]}</Badge>
      </div>
    </article>
  );
}

export default function DiscoverPage() {
  const [params, setParams] = useSearchParams();
  const applied = readQuery(params);
  const [draft, setDraft] = useState<DiscoverQuery>(applied);
  const [orgs, setOrgs] = useState<Organization[]>([]);
  const [departments, setDepartments] = useState<Organization[]>([]);
  const key = params.toString();

  useEffect(() => { setDraft(readQuery(params)); /* sync when URL changes */ }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    metaApi.organizations().then((r) => setOrgs(r.items)).catch(() => {});
    metaApi.departments().then((r) => setDepartments(r.items)).catch(() => {});
  }, []);

  const { data, error, loading, reload } = useLoader(() => eventsApi.discover(applied), [key]);

  const apply = (e: FormEvent) => {
    e.preventDefault();
    setParams(writeQuery({ ...draft, page: 1 }));
  };
  const reset = () => setParams(new URLSearchParams());
  const toggle = (field: 'category' | 'language', value: string) => {
    const current = draft[field] ?? [];
    setDraft({ ...draft, [field]: current.includes(value) ? current.filter((v) => v !== value) : [...current, value] });
  };

  return (
    <Layout>
      <h1>Discover events</h1>
      <p className="muted small">KAIST Events listings you can register for here. Announcements from the KAIST portal and KAIST email are under <Link to="/notices">KAIST Notices</Link>.</p>
      <div className="discover">
        <form className="card filters" onSubmit={apply} aria-label="Event filters">
          <h2 className="h-small">Filters</h2>
          <Field label="Keyword" hint="Title, description, organization or tags">
            {(p) => <input {...p} type="search" value={draft.q} onChange={(e) => setDraft({ ...draft, q: e.target.value })} />}
          </Field>
          <div className="two-col">
            <Field label="From" error={fieldError(error, 'from')}>
              {(p) => <DateInput control={p} calendarLabel="Choose From date" value={draft.from} onChange={(from) => setDraft({ ...draft, from })} />}
            </Field>
            <Field label="To" error={fieldError(error, 'to')}>
              {(p) => <DateInput control={p} calendarLabel="Choose To date" value={draft.to} onChange={(to) => setDraft({ ...draft, to })} />}
            </Field>
          </div>
          <p className="muted small">Dates are in KST.</p>
          <fieldset>
            <legend>Category</legend>
            <div className="checks">
              {CATEGORIES.map((c) => (
                <label key={c} className="checkbox"><input type="checkbox" checked={draft.category?.includes(c) ?? false} onChange={() => toggle('category', c)} />{CATEGORY_LABELS[c]}</label>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend>Language</legend>
            <div className="checks">
              {LANGUAGES.map((l) => (
                <label key={l} className="checkbox"><input type="checkbox" checked={draft.language?.includes(l) ?? false} onChange={() => toggle('language', l)} />{LANGUAGE_LABELS[l]}</label>
              ))}
            </div>
            <p className="muted small">Bilingual events match both English and Korean.</p>
          </fieldset>
          <Field label="Organizer">
            {(p) => (
              <select {...p} value={draft.organizationId} onChange={(e) => setDraft({ ...draft, organizationId: e.target.value })}>
                <option value="">Any organizer</option>
                {orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
              </select>
            )}
          </Field>
          <Field label="Department">
            {(p) => (
              <select {...p} value={draft.departmentId} onChange={(e) => setDraft({ ...draft, departmentId: e.target.value })}>
                <option value="">Any department</option>
                {departments.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
              </select>
            )}
          </Field>
          <Field label="Location">
            {(p) => <input {...p} value={draft.location} onChange={(e) => setDraft({ ...draft, location: e.target.value })} placeholder="e.g. E3" />}
          </Field>
          <label className="checkbox"><input type="checkbox" checked={draft.freeOnly ?? false} onChange={(e) => setDraft({ ...draft, freeOnly: e.target.checked })} />Only events with free spots</label>
          <div className="row">
            <button className="btn primary" type="submit">Apply</button>
            <button className="btn ghost" type="button" onClick={reset}>Reset filters</button>
          </div>
        </form>

        <section aria-live="polite" aria-busy={loading} className="results">
          {loading && <Loading label="Loading events…" />}
          {!loading && Boolean(error) && <ErrorBanner error={error} onRetry={reload} />}
          {!loading && !error && data && (
            <>
              <p className="muted">{data.total} event{data.total === 1 ? '' : 's'} found</p>
              {data.items.length === 0 ? (
                <div className="empty-state">
                  <p>No events match these filters. Try widening the date range or removing a filter.</p>
                  <button className="btn ghost" type="button" onClick={reset}>Reset filters</button>
                </div>
              ) : (
                <div className="grid">{data.items.map((card) => <EventCardView key={card.id} card={card} />)}</div>
              )}
              <Pagination page={data.page} totalPages={data.totalPages} total={data.total} label="Event pages"
                onPage={(page) => setParams(writeQuery({ ...applied, page }))} />
            </>
          )}
        </section>
      </div>
    </Layout>
  );
}
