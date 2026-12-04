import { useSearchParams } from 'react-router-dom';
import AdminPage from './AdminPage';
import AnalyticsPage from './AnalyticsPage';
import AuditIncidents from '../AuditIncidents';
import SchedulePage from '../schedule/SchedulePage';
import EscalationPage from '../escalation/EscalationPage';
import MaintenancePanel from './MaintenancePanel';
import AssetsPanel from './AssetsPanel';
import QualityPanel from './QualityPanel';
import './Admin.css';
import './Analytics.css';
import '../schedule/Schedule.css';
import '../escalation/Escalation.css';

// The unified admin console (Sprint 5): everything an admin does, on one page.
// Tabs switch panels in place; the open tab (and team) is kept in the URL so a refresh stays put.
const TABS = [
  ['overview', 'Teams, services & accounts'],
  ['incidents', 'Incidents & overrides'],
  ['schedule', 'Schedule'],
  ['escalation', 'Escalation'],
  ['maintenance', 'Maintenance'],
  ['assets', 'Assets & QR codes'],
  ['analytics', 'Analytics'],
];

export default function AdminConsole() {
  const [params, setParams] = useSearchParams();
  const tab = TABS.some(([key]) => key === params.get('tab')) ? params.get('tab') : 'overview';
  const team = params.get('team') || '';
  const go = (next) => setParams((p) => {
    const q = new URLSearchParams(p);
    Object.entries(next).forEach(([k, v]) => (v ? q.set(k, v) : q.delete(k)));
    return q;
  });

  return (
    <main className="page page-wide admin console">
      <p className="eyebrow">Administration</p>
      <h1>Admin console</h1>
      <nav className="admin-tabs" role="tablist" aria-label="Admin console">
        {TABS.map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            className={tab === key ? 'active' : ''}
            onClick={() => go({ tab: key })}
          >
            {label}
          </button>
        ))}
      </nav>

      <div role="tabpanel">
        {tab === 'overview' && <AdminPage embedded />}
        {tab === 'incidents' && <AuditIncidents admin embedded />}
        {tab === 'schedule' && <SchedulePage embedded team={team} onTeamChange={(t) => go({ team: t })} />}
        {tab === 'escalation' && <EscalationPage embedded team={team} onTeamChange={(t) => go({ team: t })} />}
        {tab === 'maintenance' && <MaintenancePanel />}
        {tab === 'assets' && <AssetsPanel />}
        {tab === 'analytics' && (
          <>
            <AnalyticsPage embedded />
            <QualityPanel />
          </>
        )}
      </div>
    </main>
  );
}
