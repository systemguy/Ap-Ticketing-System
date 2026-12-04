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
import AdminPage from './pages/admin/AdminPage';
import AnalyticsPage from './pages/admin/AnalyticsPage';
import ScanPage from './pages/assets/ScanPage';
import AssetsPage from './pages/assets/AssetsPage';
import AssetPage from './pages/assets/AssetPage';
import LabelsPage from './pages/assets/LabelsPage';
import MaintenancePage from './pages/maintenance/MaintenancePage';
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

        {/* Any logged-in user */}
        <Route element={<ProtectedRoute />}>
          <Route path="/profile" element={<ProfilePage />} />
          <Route path="/tickets/new" element={<NewTicketPage />} />
          <Route path="/incidents/:id/timeline" element={<IncidentTimelinePage />} />
          <Route path="/notifications" element={<NotificationsPage />} />
          {/* Sprint 5: a scanned QR label lands here (after logging in, if needed) */}
          <Route path="/scan/:code" element={<ScanPage />} />
          {/* One piece of equipment and its repair history (residents see it without names) */}
          <Route path="/assets/:id" element={<AssetPage />} />
          {/* Uptime and speed (for team leads and admins) */}
          <Route path="/performance" element={<PerformancePage />} />

          {/* Staff and admins get the team queue; auditors get the read-only audit view of every incident.
              Residents see their incidents on their profile. */}
          <Route element={<RoleRoute allow="incidents" />}>
            <Route path="/incidents" element={<Incidents />} />
          </Route>

          {/* Sprint 5: the equipment list and printable QR labels (staff, admins, auditors) */}
          <Route element={<RoleRoute allow="incidents" />}>
            <Route path="/assets" element={<AssetsPage />} />
            <Route path="/assets/labels" element={<LabelsPage />} />
          </Route>

          {/* Sprint 5: preventive maintenance schedules (admins, team leads; auditors read-only) */}
          <Route element={<RoleRoute allow="managers" />}>
            <Route path="/maintenance" element={<MaintenancePage />} />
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
            <Route path="/admin" element={<AdminPage />} />
            {/* Business analytics tab (Sprint 5) */}
            <Route path="/admin/analytics" element={<AnalyticsPage />} />
          </Route>
        </Route>

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </div>
  );
}

export default App;
