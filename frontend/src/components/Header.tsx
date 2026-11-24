import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

const ROLE_LABEL = { admin: 'Admin', registrant: '등록자', general: '일반' } as const;

export default function Header() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  return (
    <header className="header">
      <Link to="/events" className="logo">KAIST Events</Link>
      {user && (
        <nav className="nav">
          {user.role === 'admin' && <Link to="/admin">등록자 승인</Link>}
          <span className="badge">{ROLE_LABEL[user.role]}</span>
          <span>{user.name}</span>
          <button
            className="btn ghost"
            onClick={async () => {
              await logout();
              navigate('/login');
            }}
          >
            로그아웃
          </button>
        </nav>
      )}
    </header>
  );
}
