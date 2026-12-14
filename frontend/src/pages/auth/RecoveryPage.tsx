import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ApiError, errorMessage } from '../../api/client';
import { authApi } from '../../api/endpoints';
import { Field, fieldError } from '../../components/ui';
import { ThemeSelect } from '../../theme/ThemeContext';

/** Password recovery re-verifies mailbox possession (REQ-AUTH-13). */
export default function RecoveryPage() {
  const navigate = useNavigate();
  const [step, setStep] = useState<'email' | 'reset'>('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try { await fn(); } catch (err) { setError(err); } finally { setBusy(false); }
  };

  const general = error && !(error instanceof ApiError && Object.keys(error.fieldErrors).length) ? errorMessage(error) : null;

  return (
    <div className="auth-wrap">
      <div className="card auth-card">
        <div className="push-right"><ThemeSelect /></div>
        <h1>Reset password</h1>
        {step === 'email' ? (
          <form className="stack" noValidate onSubmit={(e: FormEvent) => { e.preventDefault(); run(async () => {
            const result = await authApi.requestRecovery(email);
            setMessage(result.message);
            setStep('reset');
          }); }}>
            <Field label="KAIST email" required error={fieldError(error, 'email')}>
              {(p) => <input {...p} type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" />}
            </Field>
            {general && <p className="error" role="alert">{general}</p>}
            <button className="btn primary" disabled={busy}>{busy ? 'Sending…' : 'Send reset code'}</button>
          </form>
        ) : (
          <form className="stack" noValidate onSubmit={(e: FormEvent) => { e.preventDefault(); run(async () => {
            await authApi.resetPassword(email, code, password);
            navigate('/login?reset=1');
          }); }}>
            <p className="notice" role="status">{message}</p>
            <Field label="Reset code" required error={fieldError(error, 'code')}>
              {(p) => <input {...p} inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} autoComplete="one-time-code" />}
            </Field>
            <Field label="New password" required error={fieldError(error, 'password')} hint="10 to 128 characters. All existing sessions will be signed out.">
              {(p) => <input {...p} type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />}
            </Field>
            {general && <p className="error" role="alert">{general}</p>}
            <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Reset password'}</button>
            <button className="btn link" type="button" onClick={() => setStep('email')}>Request a new code</button>
          </form>
        )}
        <p className="muted small"><Link to="/login">Back to login</Link></p>
      </div>
    </div>
  );
}
