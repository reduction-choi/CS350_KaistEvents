import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { USE_MOCK } from '../services/config';
import type { UserRole } from '../types';

export default function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [mockRole, setMockRole] = useState<UserRole>('general');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      // TODO(backend): 현재 mock 모드에서는 아무 값이나 로그인 성공
      await login({ email, password, mockRole });
      navigate('/events');
    } catch (err) {
      setError(err instanceof Error ? err.message : '로그인에 실패했습니다.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="auth-wrap">
      <form className="card auth-card" onSubmit={onSubmit}>
        <h1>KAIST Events</h1>
        <p className="muted">캠퍼스의 모든 이벤트를 한 곳에서</p>

        <label>
          이메일
          <input type="email" placeholder="you@kaist.ac.kr" value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label>
          비밀번호
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>

        {USE_MOCK && (
          <label className="dev-only">
            [개발용] 로그인 역할
            <select value={mockRole} onChange={(e) => setMockRole(e.target.value as UserRole)}>
              <option value="general">일반</option>
              <option value="registrant">등록자</option>
              <option value="admin">Admin</option>
            </select>
          </label>
        )}

        {error && <p className="error">{error}</p>}
        <button className="btn primary" disabled={submitting}>
          {submitting ? '로그인 중…' : '로그인'}
        </button>
        <p className="muted small">
          계정이 없나요? <Link to="/register">회원가입</Link>
        </p>
      </form>
    </div>
  );
}
