import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { getAnalytics } from '../../api/admin';
import { timed } from '../../api/metrics';
import { useSession } from '../../context/SessionContext';
import { ErrorList } from '../../components/Modal';
import { SEVERITIES } from '../../data/severity';
import { serviceLabel } from '../../data/services';
import StarRating from '../../components/StarRating';
import AdminTabs from './AdminTabs';
import './Admin.css';
import './Analytics.css';

// Same refresh rate as the Performance page (Sprint 4 analytics target)
const REFRESH_MS = 30_000;

// 90 -> "1 h 30 min"
function duration(minutes) {
  if (minutes == null) return '—';
  const v = Math.round(minutes);
  if (v < 1) return '< 1 min';
  const d = Math.floor(v / 1440);
  const h = Math.floor((v % 1440) / 60);
  const m = v % 60;
  return [d && `${d} d`, h && `${h} h`, !d && m && `${m} min`].filter(Boolean).join(' ') || `${v} min`;
}

// "2026-12" -> "December 2026"
const monthName = (label) => {
  const [y, m] = label.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleString(undefined, { month: 'long', year: 'numeric' });
};

const tierName = (tier) => (tier === 'final' ? 'Final step' : `Tier ${tier}`);
const percent = (x) => (x == null ? '—' : `${Math.round(x * 100)}%`);
const stars = (x) => (x == null ? '—' : x.toFixed(1));
const plural = (n, word, many = `${word}s`) => `${n.toLocaleString()} ${n === 1 ? word : many}`;

function Stat({ value, label, note }) {
  return (
    <div className="stat">
      <span className="stat-value">{value}</span>
      <span className="stat-label">{label}</span>
      {note && <span className="stat-note">{note}</span>}
    </div>
  );
}

// Horizontal bars. rows: [{ key, label, value, tag? }]
function Bars({ rows, unit, label }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="bars" aria-label={label}>
      {rows.map((r) => (
        <li key={r.key}>
          <span className="bar-label">{r.label}{r.tag && <span className="pill pill-off bar-tag">{r.tag}</span>}</span>
          <span className="bar-track" aria-hidden="true">
            <span className={`bar-fill ${r.tone ? `bar-${r.tone}` : ''}`} style={{ width: `${(r.value / max) * 100}%` }} />
          </span>
          <span className="bar-value">{r.value.toLocaleString()}{unit && <span className="muted"> {unit}</span>}</span>
        </li>
      ))}
    </ul>
  );
}

// Sprint 5: closure confirmation. Reopen rate and average rating per technician or team.
function QualityTable({ rows, kind }) {
  if (!rows.length) return <p className="muted">No incidents resolved yet.</p>;
  return (
    <div className="table-wrap">
      <table className="quality-table">
        <thead>
          <tr>
            <th scope="col">{kind === 'technician' ? 'Technician' : 'Team'}</th>
            <th scope="col" className="num">Fixes</th>
            <th scope="col" className="num">Reopened</th>
            <th scope="col" className="num">Reopen rate</th>
            <th scope="col">Average rating</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r._id || r.name}>
              <th scope="row">
                {r.name}
                {r.deleted && <span className="pill pill-off bar-tag">deleted</span>}
                {r.team && <span className="cell-hint">{r.team}</span>}
              </th>
              <td className="num">{r.resolutions}</td>
              <td className="num">{r.reopened}</td>
              <td className={`num ${r.reopenRate >= 0.25 ? 'quality-warn' : ''}`}>{percent(r.reopenRate)}</td>
              <td>
                {r.averageRating == null ? <span className="muted">No ratings</span> : (
                  <span className="quality-rating">
                    <StarRating value={Math.round(r.averageRating)} readOnly />
                    <span>{stars(r.averageRating)}</span>
                    <span className="cell-hint">from {plural(r.ratings, 'rating')}</span>
                  </span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// One small column per day of the month so far
function DayColumns({ days }) {
  const max = Math.max(1, ...days.map((d) => d.count));
  return (
    <div className="day-cols" role="img" aria-label={`Incidents filed each day this month: ${days.map((d) => `day ${d.day}, ${d.count}`).join('; ')}`}>
      {days.map((d) => (
        <div key={d.day} className="day-col" title={`Day ${d.day}: ${plural(d.count, 'incident')}`}>
          <span className="day-count">{d.count || ''}</span>
          <span className="day-area"><span className="day-bar" style={{ height: `${(d.count / max) * 100}%` }} /></span>
          <span className="day-num">{d.day}</span>
        </div>
      ))}
    </div>
  );
}

function Ranked({ rows, empty, render }) {
  if (!rows.length) return <p className="muted">{empty}</p>;
  return (
    <ol className="ranked">
      {rows.map((r, i) => (
        <li key={r.key}>
          <span className="rank">{i + 1}</span>
          {render(r)}
        </li>
      ))}
    </ol>
  );
}

// Admin dashboard, Analytics tab (Sprint 5). Everything counts history: deleted accounts, services
// and incidents are included and marked "deleted". "This month" is the calendar month (Central time).
export default function AnalyticsPage() {
  const navigate = useNavigate();
  const { logout } = useSession();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const mounted = useRef(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const d = await timed('analytics', getAnalytics);
      if (!mounted.current) return;
      setData(d);
      setError(null);
    } catch (err) {
      if (!mounted.current) return;
      if (err?.status === 401) {
        logout();
        navigate('/login', { replace: true });
        return;
      }
      setError(err);
    } finally {
      if (mounted.current) setLoading(false);
    }
  }, [logout, navigate]);

  useEffect(() => {
    mounted.current = true;
    load();
    const id = setInterval(load, REFRESH_MS);
    return () => {
      mounted.current = false;
      clearInterval(id);
    };
  }, [load]);

  const header = (
    <>
      <p className="eyebrow">Administration</p>
      <h1>Admin portal</h1>
      <p className="lede">How the business is doing: users, incidents, response times and escalations. Deleted accounts, services and incidents still count as history.</p>
      <AdminTabs />
    </>
  );

  if (!data) {
    return (
      <main className="page page-wide admin">
        {header}
        {error ? <ErrorList error={error} /> : <p className="muted">Loading analytics…</p>}
      </main>
    );
  }

  const { users, incidents, timing, topServices, topResponders, severityThisMonth, escalations, month, quality } = data;
  const monthLabel = monthName(month.label);
  const sevRows = SEVERITIES.slice().reverse().map((s) => ({
    key: s.value,
    label: s.label,
    value: severityThisMonth.find((x) => x.level === s.value)?.count ?? 0,
    tone: s.value >= 4 ? 'danger' : s.value === 3 ? 'warn' : undefined,
  }));
  const sevTotal = sevRows.reduce((n, r) => n + r.value, 0);

  return (
    <main className="page page-wide admin analytics">
      {header}

      <div className="analytics-meta">
        <span>This month = <strong>{monthLabel}</strong> (calendar month, Central time)</span>
        <span className="muted">
          Updated {new Date(data.generatedAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', second: '2-digit' })}
          {' '}· refreshes every 30 seconds
        </span>
        <button type="button" className="btn btn-outline btn-small" onClick={load} disabled={loading}>
          {loading ? 'Refreshing…' : 'Refresh now'}
        </button>
      </div>
      {error && <p className="flash flash-error" role="status">Couldn't refresh: {error.message}. Showing the last numbers.</p>}

      {/* 1. Users and incidents */}
      <section className="admin-section" aria-labelledby="volume-heading">
        <h2 id="volume-heading">Users and incidents</h2>
        <div className="stat-row">
          <Stat value={users.total.toLocaleString()} label="Registered users, all time"
            note={`${users.active.toLocaleString()} active · ${users.deleted.toLocaleString()} deleted · ${users.newThisMonth.toLocaleString()} new this month`} />
          <Stat value={incidents.allTime.toLocaleString()} label="Incidents, all time"
            note={incidents.deletedAllTime ? `includes ${plural(incidents.deletedAllTime, 'deleted incident')}` : 'none deleted'} />
          <Stat value={incidents.thisMonth.toLocaleString()} label={`Incidents in ${monthLabel}`}
            note={`${plural(incidents.resolvedThisMonth, 'incident')} resolved this month`} />
          <Stat value={incidents.openNow.toLocaleString()} label="Open right now" note="Open, Acknowledged or Investigating" />
        </div>
        <div className="analytics-card">
          <h3>Incidents filed each day this month</h3>
          {incidents.thisMonth ? <DayColumns days={incidents.perDayThisMonth} /> : <p className="muted">No incidents filed yet this month.</p>}
        </div>
      </section>

      {/* 2. Response times */}
      <section className="admin-section" aria-labelledby="timing-heading">
        <h2 id="timing-heading">Response times</h2>
        <div className="table-wrap">
          <table className="timing-table">
            <thead>
              <tr><th scope="col">Measure</th><th scope="col">All time</th><th scope="col">{monthLabel}</th></tr>
            </thead>
            <tbody>
              {[
                ['acknowledge', 'Mean time to acknowledge', 'From filing until a responder first acknowledged it'],
                ['resolve', 'Mean time to resolve', 'From filing until it was first marked Resolved'],
              ].map(([key, label, hint]) => (
                <tr key={key}>
                  <th scope="row">{label}<span className="cell-hint">{hint}</span></th>
                  {['allTime', 'thisMonth'].map((when) => (
                    <td key={when}>
                      <span className="timing-value">{duration(timing[when][key].meanMinutes)}</span>
                      <span className="cell-hint">over {plural(timing[when][key].count, 'incident')}</span>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="admin-note">"This month" averages use the incidents filed in {monthLabel}.</p>
      </section>

      {/* 3. Leaders */}
      <section className="admin-section" aria-labelledby="leaders-heading">
        <h2 id="leaders-heading">Top of {monthLabel}</h2>
        <div className="analytics-grid">
          <div className="analytics-card">
            <h3>Top 3 services by incidents</h3>
            <Ranked
              rows={topServices.map((s) => ({ ...s, key: s.name }))}
              empty="No incidents filed yet this month."
              render={(s) => (
                <>
                  <span className="ranked-name">
                    {serviceLabel(s.name)}
                    {s.deleted && <span className="pill pill-off">deleted</span>}
                    {s.team && <span className="ranked-sub">{s.team}</span>}
                  </span>
                  <span className="ranked-count">{plural(s.count, 'incident')}</span>
                </>
              )}
            />
          </div>
          <div className="analytics-card">
            <h3>Top 3 responders by incidents resolved</h3>
            <Ranked
              rows={topResponders.map((r) => ({ ...r, key: r._id }))}
              empty="Nobody has resolved an incident yet this month."
              render={(r) => (
                <>
                  <span className="ranked-name">
                    {r.name}
                    {r.deleted && <span className="pill pill-off">deleted</span>}
                    {r.team && <span className="ranked-sub">{r.team}</span>}
                  </span>
                  <span className="ranked-count">{r.resolved} resolved</span>
                </>
              )}
            />
          </div>
        </div>
      </section>

      {/* Sprint 5: fix quality, from closure confirmation */}
      {quality && (
        <section className="admin-section" aria-labelledby="quality-heading">
          <h2 id="quality-heading">Fix quality</h2>
          <p className="section-lede">
            When an incident is resolved, the resident confirms it's fixed or reopens it, and can rate the fix from 1 to 5.
            A fix counts as reopened when the resident sends it back. All time.
          </p>
          <div className="stat-row stat-row-3">
            <Stat value={percent(quality.overall.reopenRate)} label="Reopen rate" note={`${quality.overall.reopened.toLocaleString()} of ${plural(quality.overall.resolutions, 'fix', 'fixes')} reopened`} />
            <Stat value={stars(quality.overall.averageRating)} label="Average rating (out of 5)" note={plural(quality.overall.ratings, 'rating')} />
            <Stat value={quality.technicians.length.toLocaleString()} label="Technicians with fixes" note={`across ${plural(quality.teams.length, 'team')}`} />
          </div>
          <div className="analytics-grid analytics-grid-wide">
            <div>
              <h3>By technician</h3>
              <QualityTable rows={quality.technicians} kind="technician" />
            </div>
            <div>
              <h3>By team</h3>
              <QualityTable rows={quality.teams} kind="team" />
            </div>
          </div>
        </section>
      )}

      {/* 4. Severity */}
      <section className="admin-section" aria-labelledby="severity-heading">
        <h2 id="severity-heading">Incidents by severity, {monthLabel}</h2>
        <div className="analytics-card">
          {sevTotal ? <Bars rows={sevRows} label="Incidents by severity this month" /> : <p className="muted">No incidents filed yet this month.</p>}
        </div>
      </section>

      {/* 5. Escalations */}
      <section className="admin-section" aria-labelledby="escalation-heading">
        <h2 id="escalation-heading">Escalations</h2>
        <div className="stat-row stat-row-3">
          <Stat value={escalations.allTime.toLocaleString()} label="Escalations, all time"
            note={`across ${plural(escalations.incidentsEscalated.allTime, 'incident')}`} />
          <Stat value={escalations.thisMonth.toLocaleString()} label={`Escalations in ${monthLabel}`}
            note={`across ${plural(escalations.incidentsEscalated.thisMonth, 'incident')}`} />
          <Stat value={escalations.tiers.find((t) => t.tier === 'final')?.allTime.toLocaleString() ?? '0'} label="Reached the final step, all time"
            note="unassigned and pinned for an admin" />
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th scope="col">Tier</th><th scope="col">All time</th><th scope="col">{monthLabel}</th><th scope="col"><span className="sr-only">Share of all-time escalations</span></th></tr>
            </thead>
            <tbody>
              {escalations.tiers.length === 0 && (
                <tr><td colSpan={4} className="muted">No incident has escalated yet.</td></tr>
              )}
              {escalations.tiers.map((t) => (
                <tr key={t.tier}>
                  <th scope="row">{tierName(t.tier)}</th>
                  <td className="num">{t.allTime.toLocaleString()}</td>
                  <td className="num">{t.thisMonth.toLocaleString()}</td>
                  <td className="share-cell">
                    <span className="bar-track" aria-hidden="true">
                      <span className={`bar-fill ${t.tier === 'final' ? 'bar-danger' : ''}`} style={{ width: `${(t.allTime / Math.max(1, escalations.allTime)) * 100}%` }} />
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="admin-note">
          Tier 1 is the first person an unacknowledged incident escalates to, tier 2 the next, and so on, following each team's escalation policy.
          {escalations.skippedCatchUp > 0 && ` ${plural(escalations.skippedCatchUp, 'step')} happened while the timer was catching up, so nobody was notified. They still count.`}
        </p>
      </section>
    </main>
  );
}
