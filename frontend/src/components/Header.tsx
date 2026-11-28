import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

const ROLE_LABEL = { admin: 'Admin', registrant: 'Organizer', general: 'Student' } as const;

export default function Header() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  return (
    <header className="header">
      <Link to="/events" className="logo">KAIST Events</Link>
      {user && (
        <nav className="nav">
          <Link to="/my-events">My Events</Link>
          {user.role === 'admin' && <Link to="/admin">Organizer approvals</Link>}
          <span className="badge">{ROLE_LABEL[user.role]}</span>
          <span>{user.name}</span>
          <button
            className="btn ghost"
            onClick={async () => {
              await logout();
              navigate('/login');
            }}
          >
            Log out
          </button>
        </nav>
      )}
    </header>
  );
}
