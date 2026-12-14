import { useEffect, type ReactNode } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { isOrganizer, useSession } from '../auth/SessionContext';
import { ThemeSelect } from '../theme/ThemeContext';

/** Persistent navigation: Discover, My Events, Friends, Profile, Help (+ Organizer/Admin when permitted). */
export default function Layout({ children }: { children: ReactNode }) {
  const { me, logout, refresh } = useSession();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  // re-read roles/assignments from the server on navigation (e.g. after an approval or suspension)
  useEffect(() => { refresh(); }, [pathname, refresh]);
  return (
    <>
      <a className="skip-link" href="#main">Skip to content</a>
      <header className="header">
        <NavLink to="/discover" className="logo" aria-label="KAIST Events home">KAIST <span className="logo-tag" aria-hidden="true">Events</span></NavLink>
        {me && (
          <nav className="nav" aria-label="Main">
            <NavLink to="/discover">Discover</NavLink>
            <NavLink to="/notices">KAIST Notices</NavLink>
            <NavLink to="/my-events">My Events</NavLink>
            <NavLink to="/friends">Friends</NavLink>
            <NavLink to="/profile">Profile</NavLink>
            <NavLink to="/help">Help</NavLink>
            {isOrganizer(me) && <NavLink to="/organizer">Organizer</NavLink>}
            {me.isAdmin && <NavLink to="/admin">Admin</NavLink>}
            <span className="nav-user" aria-label="Signed in as">{me.name}</span>
            <ThemeSelect inHeader />
            <button
              className="btn ghost small-btn"
              type="button"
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
      <main id="main" className="container" tabIndex={-1}>{children}</main>
    </>
  );
}
