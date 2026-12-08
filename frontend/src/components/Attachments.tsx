import { useRef, useState } from 'react';
import { errorMessage } from '../api/client';
import { hostApi, type HostScope } from '../api/endpoints';
import type { FileAttachment } from '../types/api';
import { ConfirmDialog, fieldError } from './ui';

export const formatFileSize = (bytes: number | null | undefined) =>
  bytes == null ? '' : bytes >= 1_048_576 ? `${(bytes / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;

/** Download links for an event's files (students and organizers). */
export function EventAttachmentList({ eventId, files }: { eventId: string; files: FileAttachment[] }) {
  if (!files.length) return null;
  return (
    <section aria-labelledby="event-files">
      <h2 id="event-files" className="h-small">Attachments</h2>
      <ul className="file-list">
        {files.map((f) => (
          <li key={f.id}>
            <a href={`/api/events/${eventId}/attachments/${f.id}`} download={f.name}>{f.name}</a>{' '}
            <span className="muted small">{formatFileSize(f.size)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

const ACCEPT = '.pdf,.png,.jpg,.jpeg,.gif,.webp,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.hwp,.hwpx,.txt,.csv,.zip';

/** Organizer/Admin editor: upload (max 5 files, 10 MB each) and remove event attachments. */
export function AttachmentsEditor({ eventId, files, scope, readOnly, onChange }: {
  eventId: string; files: FileAttachment[]; scope: HostScope; readOnly: boolean; onChange: (files: FileAttachment[]) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [removing, setRemoving] = useState<FileAttachment | null>(null);

  const upload = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      onChange(await hostApi(scope).uploadAttachment(eventId, file));
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };

  return (
    <section className="card stack" aria-labelledby="attachments-h">
      <h2 id="attachments-h" className="h-small">Attachments</h2>
      <p className="muted small">
        Files students can download from the event page (agenda, poster, forms). Up to 5 files, 10 MB each:
        PDF, images, Word/Excel/PowerPoint, HWP, TXT, CSV or ZIP.
      </p>
      {files.length === 0 && <p className="muted small">No attachments yet.</p>}
      <ul className="file-list">
        {files.map((f) => (
          <li key={f.id}>
            <a href={`/api/events/${eventId}/attachments/${f.id}`} download={f.name}>{f.name}</a>{' '}
            <span className="muted small">{formatFileSize(f.size)}</span>
            {!readOnly && (
              <button className="btn ghost small-btn danger-text" type="button" onClick={() => setRemoving(f)}>Remove</button>
            )}
          </li>
        ))}
      </ul>
      {!readOnly && files.length < 5 && (
        <div className="field">
          <label htmlFor="event-attachment">Add a file</label>
          <input id="event-attachment" ref={input} type="file" accept={ACCEPT} disabled={busy}
            onChange={(e) => upload(e.target.files?.[0])} aria-invalid={Boolean(fieldError(error, 'attachment'))} />
          {busy && <p className="muted small" role="status">Uploading…</p>}
        </div>
      )}
      {Boolean(error) && <p className="error" role="alert">{fieldError(error, 'attachment') ?? errorMessage(error)}</p>}
      <ConfirmDialog
        open={Boolean(removing)}
        title={`Remove “${removing?.name}”?`}
        confirmLabel="Remove file"
        danger
        busy={busy}
        onCancel={() => setRemoving(null)}
        onConfirm={async () => {
          if (!removing) return;
          setBusy(true);
          setError(null);
          try {
            onChange(await hostApi(scope).deleteAttachment(eventId, removing.id));
            setRemoving(null);
          } catch (err) {
            setError(err);
          } finally {
            setBusy(false);
          }
        }}
      >
        <p>Students will no longer be able to download this file.</p>
      </ConfirmDialog>
    </section>
  );
}
