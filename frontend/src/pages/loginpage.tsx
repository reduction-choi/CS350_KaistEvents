import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { authService } from '../services/authService';
import type { DevUser } from '../types';

export default function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [users, setUsers] = useState<DevUser[]>([]);
  const [selectedUserId, setSelectedUserId] = useState('');
  const [error, setError] = useState('');
  const [loadingUsers, setLoadingUsers] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let active = true;
    authService.devUsers()
      .then((availableUsers) => {
        if (!active) return;
        setUsers(availableUsers);
        setSelectedUserId(availableUsers.find((user) => user.id === 'student')?.id ?? availableUsers[0]?.id ?? '');
      })
      .catch((err: unknown) => {
        if (active) setError(err instanceof Error ? err.message : 'Sample users could not be loaded.');
      })
      .finally(() => {
        if (active) setLoadingUsers(false);
      });
    return () => { active = false; };
  }, []);

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const selectedUser = users.find(({ id }) => id === selectedUserId);
      if (!selectedUser) throw new Error('Choose a sample user.');
      await login({ email: selectedUser.email, password: '', devUserId: selectedUser.id });
      navigate('/events');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to switch sample user.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="auth-wrap">
      <form className="card auth-card" onSubmit={onSubmit}>
        <h1>KAIST Events</h1>
        <p className="muted">Development and test sample accounts</p>

        <label htmlFor="sample-user">Sample user</label>
        <select
          id="sample-user"
          value={selectedUserId}
          onChange={(event) => setSelectedUserId(event.target.value)}
          disabled={loadingUsers || users.length === 0 || submitting}
        >
          {users.map((user) => (
            <option key={user.id} value={user.id}>
              {user.name} — {user.role}{user.accountStatus === 'SUSPENDED' ? ' — Suspended' : ''}
            </option>
          ))}
        </select>

        {loadingUsers && <p className="muted" role="status">Loading sample users…</p>}
        {!loadingUsers && users.length === 0 && !error && (
          <p className="muted">Sample identities are available only when the backend explicitly runs in development or test mode.</p>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn primary" disabled={loadingUsers || users.length === 0 || submitting}>
          {submitting ? 'Switching…' : 'Continue as sample user'}
        </button>
        <p className="muted small">
          Need an account? <Link to="/register">Register</Link>
        </p>
      </form>
    </div>
  );
}
