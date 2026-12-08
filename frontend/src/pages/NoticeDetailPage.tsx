import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ApiError } from '../api/client';
import { feedApi } from '../api/endpoints';
import Layout from '../components/Layout';
import { Badge, ErrorBanner, Loading, useLoader } from '../components/ui';
import { formatKst } from '../lib/format';
import { SOURCE_LABEL } from './NoticesPage';

const formatSize = (bytes: number | null) =>
  bytes == null ? '' : bytes > 1_048_576 ? `${(bytes / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;

/**
 * Email HTML is shown in a sandboxed frame: no scripts, no access to this site;
 * links open in a new tab.
 */
function EmailBody({ html }: { html: string }) {
  const doc = `<!doctype html><html><head><meta charset="utf-8"><base target="_blank">
    <style>body{font-family:system-ui,sans-serif;font-size:14px;line-height:1.5;margin:12px;color:#1c2430;word-break:break-word}img{max-width:100%;height:auto}</style>
    </head><body>${html}</body></html>`;
  return (
    <iframe
      className="email-frame"
      title="Email content"
      sandbox="allow-popups allow-popups-to-escape-sandbox"
      srcDoc={doc}
      referrerPolicy="no-referrer"
    />
  );
}

export default function NoticeDetailPage() {
  const { itemId = '' } = useParams();
  const { data, error, loading, reload } = useLoader(() => feedApi.get(itemId), [itemId]);
  const [plain, setPlain] = useState(false);

  return (
    <Layout>
      <p><Link to="/notices">← Back to KAIST notices</Link></p>
      {loading && <Loading />}
      {!loading && Boolean(error) && (error instanceof ApiError && error.status === 404
        ? <p className="notice" role="alert">This notice is no longer available.</p>
        : <ErrorBanner error={error} onRetry={reload} />)}
      {data && !loading && (
        <article className="card stack">
          <div className="row wrap">
            <Badge tone={data.source === 'PORTAL' ? 'info' : 'warn'}>{SOURCE_LABEL[data.source]}</Badge>
            <span className="muted small">{formatKst(data.postedAt)}</span>
          </div>
          <h1>{data.title}</h1>
          <dl className="my-event-meta">
            {data.source === 'EMAIL' ? (
              <>
                <div><dt>From</dt><dd>{data.senderName}{data.senderEmail ? ` <${data.senderEmail}>` : ''}</dd></div>
                {data.recipientCount != null && <div><dt>Sent to</dt><dd>{data.recipientCount} recipient{data.recipientCount === 1 ? '' : 's'} (addresses are not stored)</dd></div>}
              </>
            ) : (
              <>
                {data.boardName && <div><dt>Board</dt><dd>{data.boardName}</dd></div>}
                {(data.department || data.senderName) && <div><dt>Posted by</dt><dd>{[data.department, data.senderName].filter(Boolean).join(' · ')}</dd></div>}
              </>
            )}
          </dl>

          {data.source === 'PORTAL' && data.url && (
            <p><a className="btn primary" href={data.url} target="_blank" rel="noopener noreferrer">Open on the KAIST portal</a> <span className="muted small">(KAIST login required)</span></p>
          )}

          {data.attachments.length > 0 && (
            <section>
              <h2 className="h-small">Attachments</h2>
              <ul className="file-list">
                {data.attachments.map((a, i) => (
                  <li key={a.id ?? `${a.name}-${i}`}>
                    {a.downloadable && a.id
                      ? <a href={`/api/kaist-feed/${data.id}/attachments/${a.id}`} download={a.name ?? undefined}>{a.name}</a>
                      : <span>{a.name}</span>}{' '}
                    <span className="muted small">{formatSize(a.size)}</span>
                    {!a.downloadable && (
                      <span className="muted small">
                        {' '}· {a.reason === 'too_large' ? 'too large to copy — open it in KAIST mail'
                          : a.reason === 'pending' ? 'will be copied at the next update'
                            : 'not available — open it in KAIST mail'}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {(data.bodyHtml || data.bodyText) && (
            <section className="stack">
              {data.bodyHtml && (
                <div>
                  <button className="btn ghost small-btn" type="button" onClick={() => setPlain((v) => !v)}>
                    {plain ? 'Show formatted' : 'Show plain text'}
                  </button>
                </div>
              )}
              {data.bodyHtml && !plain ? <EmailBody html={data.bodyHtml} /> : <p className="pre-wrap">{data.bodyText}</p>}
            </section>
          )}
        </article>
      )}
    </Layout>
  );
}
