import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useSession } from '../auth/SessionContext';
import Layout from './Layout';

/**
 * Redirects unauthenticated users to login and returns them afterwards (REQ-UI-07).
 * Server-side authorization is still enforced on every API call.
 */
export default function RequireAuth({ children, admin = false, organizer = false }: { children: ReactNode; admin?: boolean; organizer?: boolean }) {
  const { me, loading } = useSession();
  const location = useLocation();
  if (loading) return <div className="center" role="status">Loading…</div>;
  if (!me) return <Navigate to={`/login?next=${encodeURIComponent(location.pathname + location.search)}`} replace />;
  if (admin && !me.isAdmin) {
    return <Layout><div className="notice" role="alert">You do not have permission to view this page.</div></Layout>;
  }
  if (organizer && !me.organizerAssignments.length && !me.isAdmin) {
    return <Layout><div className="notice" role="alert">You do not manage any organization. You can request organizer access from your Profile page.</div></Layout>;
  }
  return <>{children}</>;
}
