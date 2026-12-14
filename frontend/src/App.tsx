import type { ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { SessionProvider } from './auth/SessionContext';
import RequireAuth from './components/RequireAuth';
import LoginPage from './pages/auth/LoginPage';
import SignupPage from './pages/auth/SignupPage';
import RecoveryPage from './pages/auth/RecoveryPage';
import DiscoverPage from './pages/DiscoverPage';
import EventDetailPage from './pages/EventDetailPage';
import MyEventsPage from './pages/MyEventsPage';
import FriendsPage from './pages/FriendsPage';
import UserProfilePage from './pages/UserProfilePage';
import ProfilePage from './pages/ProfilePage';
import HelpPage from './pages/HelpPage';
import NoticesPage from './pages/NoticesPage';
import NoticeDetailPage from './pages/NoticeDetailPage';
import OrganizerDashboard from './pages/organizer/OrganizerDashboard';
import EventEditorPage from './pages/organizer/EventEditorPage';
import ParticipantsPage from './pages/organizer/ParticipantsPage';
import AdminPage from './pages/admin/AdminPage';
import { ThemeProvider } from './theme/ThemeContext';

const auth = (node: ReactNode) => <RequireAuth>{node}</RequireAuth>;
const organizer = (node: ReactNode) => <RequireAuth organizer>{node}</RequireAuth>;
const admin = (node: ReactNode) => <RequireAuth admin>{node}</RequireAuth>;

export default function App() {
  return (
    <ThemeProvider>
      <SessionProvider>
        <BrowserRouter>
        <Routes>
          {/* public: signup, verification, login and recovery only (SRS 2.3) */}
          <Route path="/login" element={<LoginPage />} />
          <Route path="/signup" element={<SignupPage />} />
          <Route path="/recover" element={<RecoveryPage />} />

          {/* students */}
          <Route path="/discover" element={auth(<DiscoverPage />)} />
          <Route path="/events/:eventId" element={auth(<EventDetailPage />)} />
          <Route path="/my-events" element={auth(<MyEventsPage />)} />
          <Route path="/my-events/:enrollmentId" element={auth(<MyEventsPage />)} />
          <Route path="/friends" element={auth(<FriendsPage />)} />
          <Route path="/users/:userId" element={auth(<UserProfilePage />)} />
          <Route path="/profile" element={auth(<ProfilePage />)} />
          <Route path="/help" element={auth(<HelpPage />)} />
          <Route path="/notices" element={auth(<NoticesPage />)} />
          <Route path="/notices/:itemId" element={auth(<NoticeDetailPage />)} />

          {/* organizers */}
          <Route path="/organizer" element={organizer(<OrganizerDashboard />)} />
          <Route path="/organizer/events/new" element={organizer(<EventEditorPage scope="organizer" />)} />
          <Route path="/organizer/events/:eventId/edit" element={organizer(<EventEditorPage scope="organizer" />)} />
          <Route path="/organizer/events/:eventId/participants" element={organizer(<ParticipantsPage scope="organizer" />)} />

          {/* admins */}
          <Route path="/admin" element={<Navigate to="/admin/organizations" replace />} />
          <Route path="/admin/events/:eventId/edit" element={admin(<EventEditorPage scope="admin" />)} />
          <Route path="/admin/events/:eventId/participants" element={admin(<ParticipantsPage scope="admin" />)} />
          <Route path="/admin/:section" element={admin(<AdminPage />)} />

          <Route path="/events" element={<Navigate to="/discover" replace />} />
          <Route path="*" element={<Navigate to="/discover" replace />} />
        </Routes>
        </BrowserRouter>
      </SessionProvider>
    </ThemeProvider>
  );
}
