import { useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { ApiError } from '../../api/client';
import { authApi } from '../../api/endpoints';
import { useSession } from '../../auth/SessionContext';
import { Field } from '../../components/ui';
import { ThemeSelect } from '../../theme/ThemeContext';

/** Only allow same-app relative paths as the return target. */
export const safeNext = (value: string | null) => (value && value.startsWith('/') && !value.startsWith('//') ? value : '/discover');

export default function LoginPage() {
  const { me, setMe } = useSession();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'));
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);

  if (me) return <Navigate to={next} replace />;

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const { user } = await authApi.login(email, password);
      setMe(user);
      navigate(next, { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err : new ApiError(0, { message: 'Login failed.' }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-wrap">
      <form className="card auth-card" onSubmit={onSubmit} noValidate>
        <div className="push-right"><ThemeSelect /></div>
        <h1>KAIST Events</h1>
        <p className="muted">Log in with your KAIST email.</p>
        {params.get('signedUp') && <p className="notice" role="status">Account created. Welcome!</p>}
        {params.get('reset') && <p className="notice" role="status">Password reset. Log in with your new password.</p>}
        {params.get('deleted') && <p className="notice" role="status">Your account has been deleted. You can sign up again with the same email at any time.</p>}
        <Field label="KAIST email">
          {(p) => <input {...p} type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@kaist.ac.kr" />}
        </Field>
        <Field label="Password">
          {(p) => <input {...p} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />}
        </Field>
        {error && (
          <p className="error" role="alert">
            {error.code === 'ACCOUNT_SUSPENDED' ? 'This account is suspended. Contact an administrator.' : error.message}
          </p>
        )}
        <button className="btn primary" type="submit" disabled={busy}>{busy ? 'Logging in…' : 'Log in'}</button>
        <p className="small"><Link to="/recover">Forgot password?</Link></p>
        <p className="muted small">New to KAIST Events? <Link to="/signup">Create an account</Link></p>
      </form>
    </div>
  );
}
