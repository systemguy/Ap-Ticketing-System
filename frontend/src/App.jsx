import { Routes, Route, Navigate } from 'react-router-dom';
import NavBar from './components/NavBar';
import Home from './pages/Home';
import Auth from './pages/Auth';
import Incidents from './pages/Incidents';
import Services from './pages/Services';
import ProtectedRoute from './components/ProtectedRoute';
import RoleRoute from './components/RoleRoute';
import ProfilePage from './pages/ProfilePage';
import IncidentTimelinePage from './pages/IncidentTimelinePage';
import NewTicketPage from './pages/NewTicketPage';
import AdminConsole from './pages/admin/AdminConsole';
import ScanPage from './pages/ScanPage';
import AssetHistoryPage from './pages/AssetHistoryPage';
import SchedulePage from './pages/schedule/SchedulePage';
import EscalationPage from './pages/escalation/EscalationPage';
import NotificationsPage from './pages/NotificationsPage';
import PerformancePage from './pages/PerformancePage';

function App() {
  return (
    <div className="app-shell">
      <NavBar />
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/services" element={<Services />} />
        <Route path="/login" element={<Auth />} />
        {/* An asset's QR code points here (works logged out: log in, then back to the form) */}
        <Route path="/scan/:code" element={<ScanPage />} />

        {/* Any logged-in user */}
        <Route element={<ProtectedRoute />}>
          <Route path="/profile" element={<ProfilePage />} />
          <Route path="/tickets/new" element={<NewTicketPage />} />
          <Route path="/incidents/:id/timeline" element={<IncidentTimelinePage />} />
          <Route path="/notifications" element={<NotificationsPage />} />
          {/* One asset's repair history (its team, admins and auditors; the backend checks) */}
          <Route path="/assets/:code" element={<AssetHistoryPage />} />
          {/* Uptime and speed (for team leads and admins) */}
          <Route path="/performance" element={<PerformancePage />} />

          {/* Staff and admins get the team queue; auditors get the read-only audit view of every incident.
              Residents see their incidents on their profile. */}
          <Route element={<RoleRoute allow="incidents" />}>
            <Route path="/incidents" element={<Incidents />} />
          </Route>

          {/* Staff and admins only */}
          <Route element={<RoleRoute allow="queue" />}>
            {/* On-call calendar, one page per team. Leads (and admins) can add and change shifts. */}
            <Route path="/schedule" element={<SchedulePage />} />
            <Route path="/schedule/:team" element={<SchedulePage />} />
            {/* Escalation policy per team: who gets an unacknowledged ticket, and when. Leads (and admins) edit it. */}
            <Route path="/escalation" element={<EscalationPage />} />
            <Route path="/escalation/:team" element={<EscalationPage />} />
          </Route>

          {/* Admins only */}
          <Route element={<RoleRoute allow="admin" />}>
            {/* The unified admin console: every admin tool on one page, in tabs */}
            <Route path="/admin" element={<AdminConsole />} />
            {/* Old analytics link now opens the console's Analytics tab */}
            <Route path="/admin/analytics" element={<Navigate to="/admin?tab=analytics" replace />} />
          </Route>
        </Route>

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </div>
  );
}

export default App;
