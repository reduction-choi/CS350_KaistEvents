import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { ApiError, errorMessage } from '../api/client';
import { authApi } from '../api/endpoints';

/* ------------------------------------------------------------ form fields */

interface FieldProps {
  label: string;
  error?: string;
  hint?: ReactNode;
  required?: boolean;
  children: (props: { id: string; 'aria-invalid': boolean; 'aria-describedby'?: string }) => ReactNode;
}

/** Labelled control with field-specific error beside it (REQ-UI-02, REQ-UI-04). */
export function Field({ label, error, hint, required, children }: FieldProps) {
  const id = useId();
  const describedBy = [hint ? `${id}-hint` : '', error ? `${id}-error` : ''].filter(Boolean).join(' ') || undefined;
  return (
    <div className="field">
      <label htmlFor={id}>{label}{required && <span aria-hidden="true"> *</span>}{required && <span className="sr-only"> (required)</span>}</label>
      {hint && <p id={`${id}-hint`} className="muted small hint">{hint}</p>}
      {children({ id, 'aria-invalid': Boolean(error), 'aria-describedby': describedBy })}
      {error && <p id={`${id}-error`} className="error" role="alert">{error}</p>}
    </div>
  );
}

type FieldControlProps = Parameters<FieldProps['children']>[0];

/* ------------------------------------------------------------ event image */

/**
 * The organizer's image, or the default banner when none was uploaded (client decision #8).
 * The default banner is decorative text on a gradient, so screen readers get one short label.
 */
export function EventBanner({ url, alt, title, caption, className }: {
  url: string | null;
  alt?: string | null;
  title: string;
  caption?: string;
  className: string;
}) {
  if (url) return <img className={className} src={url} alt={alt || `Event image for ${title}`} loading="lazy" />;
  return (
    <div className={`${className} placeholder default-banner`} role="img" aria-label={`Default banner for ${title}`}>
      <span aria-hidden="true">{caption || 'KAIST Events'}</span>
    </div>
  );
}

const CalendarIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
    <rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" />
  </svg>
);

/**
 * Date (YYYY-MM-DD) or date and time (YYYY-MM-DD HH:MM, 24-hour) typed in English whatever the browser
 * language; native date inputs show the browser's own format (e.g. 연도-월-일). With `withTime` the value
 * keeps the datetime-local format (YYYY-MM-DDTHH:MM). The calendar button opens the native picker as a shortcut.
 */
export function DateInput({ control, value, onChange, calendarLabel, withTime = false, disabled }: {
  control: FieldControlProps;
  value: string | undefined;
  onChange: (value: string) => void;
  calendarLabel: string;
  withTime?: boolean;
  disabled?: boolean;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const complete = withTime ? /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/ : /^\d{4}-\d{2}-\d{2}$/;
  const openPicker = () => {
    const el = picker.current;
    if (!el) return;
    try { el.showPicker(); } catch { el.focus(); }
  };
  return (
    <div className="date-input">
      <input {...control} type="text" autoComplete="off" disabled={disabled}
        placeholder={withTime ? 'YYYY-MM-DD HH:MM' : 'YYYY-MM-DD'} maxLength={withTime ? 16 : 10}
        value={withTime ? (value ?? '').replace('T', ' ') : (value ?? '')}
        onChange={(e) => onChange(withTime ? e.target.value.replace(' ', 'T') : e.target.value.trim())} />
      <button type="button" className="date-input-button" onClick={openPicker} aria-label={calendarLabel} disabled={disabled}>
        <CalendarIcon />
      </button>
      <input ref={picker} type={withTime ? 'datetime-local' : 'date'} className="date-input-picker" tabIndex={-1} aria-hidden="true"
        value={value && complete.test(value) ? value : ''} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

/** File chooser with English text whatever the browser language (the native one shows e.g. 파일 선택). */
export function FileInput({ control, accept, onFile, disabled }: {
  control: FieldControlProps;
  accept: string;
  onFile: (file: File | undefined) => void;
  disabled?: boolean;
}) {
  const [fileName, setFileName] = useState('');
  return (
    <div className="file-input">
      <input {...control} type="file" className="sr-only" accept={accept} disabled={disabled}
        onChange={(e) => { const file = e.target.files?.[0]; setFileName(file?.name ?? ''); onFile(file); }} />
      <label htmlFor={control.id} className="btn ghost small-btn" aria-hidden="true">Choose file</label>
      <span className="muted small" aria-hidden="true">{fileName || 'No file chosen'}</span>
    </div>
  );
}

export function ErrorBanner({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  if (!error) return null;
  return (
    <div className="error-panel" role="alert">
      <p>{errorMessage(error)}</p>
      {onRetry && <button className="btn ghost" type="button" onClick={onRetry}>Retry</button>}
    </div>
  );
}

export function Loading({ label = 'Loading…' }: { label?: string }) {
  return <p className="muted" role="status">{label}</p>;
}

export function Pagination({ page, totalPages, total, onPage, label }: { page: number; totalPages: number; total: number; onPage: (page: number) => void; label: string }) {
  if (totalPages <= 1) return <p className="muted small">{total} result{total === 1 ? '' : 's'}</p>;
  return (
    <nav className="pagination" aria-label={label}>
      <button className="btn ghost" type="button" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</button>
      <span>Page {page} of {totalPages} · {total} results</span>
      <button className="btn ghost" type="button" disabled={page >= totalPages} onClick={() => onPage(page + 1)}>Next</button>
    </nav>
  );
}

export function Badge({ children, tone = 'info' }: { children: ReactNode; tone?: 'info' | 'ok' | 'warn' | 'bad' | 'muted' }) {
  return <span className={`status-badge tone-${tone}`}>{children}</span>;
}

export function Avatar({ url, name, size = 40 }: { url: string | null; name: string; size?: number }) {
  if (url) return <img className="avatar" src={url} alt={`Profile picture of ${name}`} width={size} height={size} />;
  // fallback when no profile image exists (REQ-UI-09)
  return <span className="avatar avatar-fallback" style={{ width: size, height: size }} role="img" aria-label={`${name} (no profile picture)`}>{name.slice(0, 1).toUpperCase()}</span>;
}

/* ------------------------------------------------------------ dialogs */

interface ConfirmProps {
  open: boolean;
  title: string;
  children: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  busy?: boolean;
  error?: unknown;
  confirmDisabled?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/** Modal confirmation showing target and consequence (REQ-SAFE-01). Uses native <dialog> for focus handling. */
export function ConfirmDialog({ open, title, children, confirmLabel, danger, busy, error, confirmDisabled, onConfirm, onCancel }: ConfirmProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);
  return (
    <dialog ref={ref} className="dialog" aria-labelledby={titleId} onCancel={(e) => { e.preventDefault(); if (!busy) onCancel(); }}>
      <h2 id={titleId}>{title}</h2>
      <div className="dialog-body">{children}</div>
      {Boolean(error) && <p className="error" role="alert">{errorMessage(error)}</p>}
      <div className="dialog-actions">
        <button className="btn ghost" type="button" onClick={onCancel} disabled={busy}>Go back</button>
        <button className={`btn ${danger ? 'danger' : 'primary'}`} type="button" onClick={onConfirm} disabled={busy || confirmDisabled}>
          {busy ? 'Working…' : confirmLabel}
        </button>
      </div>
    </dialog>
  );
}

/**
 * Confirms a finished action, then moves to another page after a short pause.
 * "Go now" (or Escape) leaves at once.
 */
export function RedirectNotice({ title, message, to, destination, delayMs = 3000 }: {
  title: string;
  message: string;
  to: string;
  destination: string;
  delayMs?: number;
}) {
  const navigate = useNavigate();
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [secondsLeft, setSecondsLeft] = useState(Math.ceil(delayMs / 1000));
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    const leave = setTimeout(() => navigate(to), delayMs);
    const tick = setInterval(() => setSecondsLeft((s) => Math.max(0, s - 1)), 1000);
    return () => { clearTimeout(leave); clearInterval(tick); };
  }, [navigate, to, delayMs]);
  return (
    <dialog ref={ref} className="dialog" aria-labelledby={titleId} onCancel={(e) => { e.preventDefault(); navigate(to); }}>
      <h2 id={titleId}>{title}</h2>
      <p role="status">{message}</p>
      <p className="muted small">Going to {destination} in {secondsLeft} s…</p>
      <div className="dialog-actions">
        <button className="btn primary" type="button" autoFocus onClick={() => navigate(to)}>Go now</button>
      </div>
    </dialog>
  );
}

/**
 * Runs a sensitive Admin action; if the server answers REAUTH_REQUIRED, asks for the
 * password (REQ-SEC-13) and retries once.
 */
export function useReauth() {
  const [pending, setPending] = useState<null | { resolve: (ok: boolean) => void }>(null);
  const [password, setPassword] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  async function run<T>(action: () => Promise<T>): Promise<T> {
    try {
      return await action();
    } catch (err) {
      if (!(err instanceof ApiError) || err.code !== 'REAUTH_REQUIRED') throw err;
      const ok = await new Promise<boolean>((resolve) => setPending({ resolve }));
      if (!ok) throw new Error('Password confirmation was cancelled.');
      return action();
    }
  }

  const dialog = (
    <ConfirmDialog
      open={Boolean(pending)}
      title="Confirm your password"
      confirmLabel="Confirm"
      busy={busy}
      error={error}
      confirmDisabled={!password}
      onCancel={() => { pending?.resolve(false); setPending(null); setPassword(''); setError(null); }}
      onConfirm={async () => {
        setBusy(true);
        setError(null);
        try {
          await authApi.reauth(password);
          pending?.resolve(true);
          setPending(null);
          setPassword('');
        } catch (err) {
          setError(err);
        } finally {
          setBusy(false);
        }
      }}
    >
      <p>This action requires recent confirmation of your password (valid for 10 minutes).</p>
      <Field label="Password">
        {(p) => <input {...p} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />}
      </Field>
    </ConfirmDialog>
  );
  return { run, dialog };
}

/** Small hook for "load data with loading/error/retry". */
export function useLoader<T>(loader: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    loader()
      .then((value) => { if (active) setData(value); })
      .catch((err) => { if (active) setError(err); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  return { data, setData, error, loading, reload: () => setTick((t) => t + 1) };
}

export const fieldError = (error: unknown, field: string) =>
  error instanceof ApiError ? error.fieldErrors[field] : undefined;
