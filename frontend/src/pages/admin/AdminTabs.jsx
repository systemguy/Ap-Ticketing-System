import { NavLink } from 'react-router-dom';

// Tabs across the top of the admin dashboard
export default function AdminTabs() {
  return (
    <nav className="admin-tabs" aria-label="Admin dashboard">
      <NavLink to="/admin" end>Teams &amp; accounts</NavLink>
      <NavLink to="/admin/analytics">Analytics</NavLink>
    </nav>
  );
}
