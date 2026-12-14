import { useEffect, useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { ApiError, errorMessage } from '../../api/client';
import { authApi } from '../../api/endpoints';
import { useSession } from '../../auth/SessionContext';
import { Field, fieldError } from '../../components/ui';
import { formatKst } from '../../lib/format';
import { ThemeSelect } from '../../theme/ThemeContext';

type Step = 'details' | 'code' | 'password';

/** Data-use notice shown before account creation (REQ-SEC-12). */
export function DataUseNotice() {
  return (
    <div className="data-notice" aria-label="Data-use notice">
      <h2>Data-use notice</h2>
      <ul>
        <li>Your name, KAIST email, profile picture and bio are visible to other signed-in KAIST Events users (not to the public internet). Blocked users cannot see your profile.</li>
        <li>Each enrollment is <strong>Private</strong> by default. If you mark one <strong>Public</strong>, only your accepted friends can see that you registered.</li>
        <li>Organizers of an event and Admins can see your registration, including private ones and your answers to the event&apos;s questions.</li>
        <li>We send email only: verification codes, registration updates, event changes, reminders, friend requests and announcements.</li>
        <li>Event and enrollment history is kept for at least 12 months after the event ends.</li>
      </ul>
    </div>
  );
}

export default function SignupPage() {
  const { me, setMe } = useSession();
  const navigate = useNavigate();
  const [step, setStep] = useState<Step>('details');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [consent, setConsent] = useState(false);
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [resendAt, setResendAt] = useState(0);
  const [nowMs, setNowMs] = useState(Date.now());
  const [error, setError] = useState<unknown>(null);
  const [localErrors, setLocalErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  if (me) return <Navigate to="/discover" replace />;

  const run = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  const requestCode = () => run(async () => {
    const result = await authApi.requestSignupCode(name, email);
    setEmail(result.email);
    setExpiresAt(result.expiresAt);
    setResendAt(Date.now() + result.resendAfterSeconds * 1000);
    setStep('code');
  });

  const onDetails = (e: FormEvent) => { e.preventDefault(); requestCode(); };
  const onCode = (e: FormEvent) => {
    e.preventDefault();
    run(async () => {
      await authApi.verifySignupCode(email, code);
      setStep('password');
    });
  };
  const onPassword = (e: FormEvent) => {
    e.preventDefault();
    const errors: Record<string, string> = {};
    if ([...password].length < 10) errors.password = 'Password must be at least 10 characters.';
    if ([...password].length > 128) errors.password = 'Password must be at most 128 characters.';
    if (password !== confirm) errors.confirm = 'Passwords do not match.';
    if (!consent) errors.consent = 'You must accept the data-use notice.';
    setLocalErrors(errors);
    if (Object.keys(errors).length) return;
    run(async () => {
      const { user } = await authApi.completeSignup({ email, code, password, consent, name });
      setMe(user);
      navigate('/discover', { replace: true });
    });
  };

  const fe = (field: string) => localErrors[field] ?? fieldError(error, field);
  const resendIn = Math.max(0, Math.ceil((resendAt - nowMs) / 1000));
  const generalError = error && !(error instanceof ApiError && Object.keys(error.fieldErrors).length) ? errorMessage(error) : null;

  return (
    <div className="auth-wrap">
      <div className="card auth-card wide">
        <div className="push-right"><ThemeSelect /></div>
        <h1>Create your account</h1>
        <ol className="steps" aria-label="Signup steps">
          <li aria-current={step === 'details' ? 'step' : undefined}>1. KAIST email</li>
          <li aria-current={step === 'code' ? 'step' : undefined}>2. Verification code</li>
          <li aria-current={step === 'password' ? 'step' : undefined}>3. Password</li>
        </ol>

        {step === 'details' && (
          <form onSubmit={onDetails} noValidate className="stack">
            <Field label="Name" required error={fe('name')}>
              {(p) => <input {...p} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} autoComplete="name" />}
            </Field>
            <Field label="KAIST email" required error={fe('email')} hint="Only @kaist.ac.kr addresses can sign up.">
              {(p) => <input {...p} type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@kaist.ac.kr" autoComplete="email" />}
            </Field>
            {generalError && <p className="error" role="alert">{generalError}</p>}
            <button className="btn primary" disabled={busy}>{busy ? 'Sending…' : 'Send verification code'}</button>
          </form>
        )}

        {step === 'code' && (
          <form onSubmit={onCode} noValidate className="stack">
            <p>We sent a six-digit code to <strong>{email}</strong> if this address can be used.</p>
            {expiresAt && <p className="muted small">The code expires at {formatKst(expiresAt)} and can be used once.</p>}
            <Field label="Verification code" required error={fe('code')}>
              {(p) => <input {...p} inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />}
            </Field>
            {generalError && <p className="error" role="alert">{generalError}</p>}
            <button className="btn primary" disabled={busy || code.length !== 6}>{busy ? 'Checking…' : 'Verify code'}</button>
            <button className="btn ghost" type="button" disabled={busy || resendIn > 0} onClick={requestCode}>
              {resendIn > 0 ? `Resend code in ${resendIn}s` : 'Resend code'}
            </button>
            <button className="btn link" type="button" onClick={() => setStep('details')}>Use a different email</button>
          </form>
        )}

        {step === 'password' && (
          <form onSubmit={onPassword} noValidate className="stack">
            <Field label="Password" required error={fe('password')} hint="10 to 128 characters. Spaces and any characters are allowed.">
              {(p) => <input {...p} type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />}
            </Field>
            <Field label="Confirm password" required error={fe('confirm')}>
              {(p) => <input {...p} type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />}
            </Field>
            <DataUseNotice />
            <label className="checkbox">
              <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} aria-invalid={Boolean(fe('consent'))} />
              I have read and accept the data-use notice.
            </label>
            {fe('consent') && <p className="error" role="alert">{fe('consent')}</p>}
            {fe('code') && <p className="error" role="alert">{fe('code')} <button className="btn link" type="button" onClick={() => setStep('code')}>Back to code</button></p>}
            {generalError && <p className="error" role="alert">{generalError}</p>}
            <button className="btn primary" disabled={busy}>{busy ? 'Creating…' : 'Create account'}</button>
          </form>
        )}
        <p className="muted small">Already have an account? <Link to="/login">Log in</Link></p>
      </div>
    </div>
  );
}
