import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { createSchedule, deleteSchedule, listSchedules, restoreSchedule, updateSchedule } from '../../api/maintenance';
import { listAssets } from '../../api/assets';
import { useSession } from '../../context/SessionContext';
import { serviceLabel } from '../../data/services';
import { severityOf } from '../../data/severity';
import { formatDate, formatStatus } from '../../utils/incidents';
import { centralToday, everyText, longDate, occurrenceDate } from '../../utils/recurrence';
import Modal from '../../components/Modal';
import ScheduleForm from './ScheduleForm';
import '../admin/Admin.css';
import './Maintenance.css';

const inDays = (key, days) => occurrenceDate(key, days, 'days', 1);

function OnTime({ run }) {
  if (run.onTime === true) return <span className="pill pill-ok">On time</span>;
  if (run.onTime === false) return <span className="pill pill-warn">{run.resolvedAt ? 'Late' : 'Overdue'}</span>;
  return <span className="pill pill-off">In progress</span>;
}

// Sprint 5: Preventive Maintenance Scheduler. Admins and team leads set up recurring tasks; when one
// comes due, the system files an incident and assigns it through the on-call rotation.
export default function MaintenancePage() {
  const navigate = useNavigate();
  const { logout } = useSession();
  const [data, setData] = useState(null);
  const [assets, setAssets] = useState([]);
  const [error, setError] = useState(null);
  const [flash, setFlash] = useState(null);
  const [form, setForm] = useState(null); // null | 'new' | schedule being edited
  const [confirm, setConfirm] = useState(null); // schedule to delete
  const [busy, setBusy] = useState(false);
  const [showDeleted, setShowDeleted] = useState(false);

  const handleAuth = useCallback((err) => {
    if (err?.status !== 401) return false;
    logout();
    navigate('/login', { replace: true });
    return true;
  }, [logout, navigate]);

  const load = useCallback(async () => {
    try {
      setData(await listSchedules(showDeleted));
      setError(null);
    } catch (err) {
      if (!handleAuth(err)) setError(err);
    }
  }, [showDeleted, handleAuth]);

  useEffect(() => { load(); }, [load]);
  // The equipment list for the form (optional: a failure just leaves the picker empty)
  useEffect(() => { listAssets().then((d) => setAssets(d.assets)).catch(() => {}); }, []);

  async function run(action) {
    setBusy(true);
    setFlash(null);
    try {
      const res = await action();
      setFlash({ ok: true, text: res.message });
      await load();
      return true;
    } catch (err) {
      if (!handleAuth(err)) setFlash({ ok: false, text: err.message });
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function save(fields) {
    const res = form === 'new' ? await createSchedule(fields) : await updateSchedule(form._id, fields);
    setForm(null);
    setFlash({ ok: true, text: res.message });
    await load();
  }

  const summary = useMemo(() => {
    if (!data) return null;
    const live = data.schedules.filter((s) => s.active);
    const today = centralToday();
    const week = inDays(today, 7);
    const runs = live.flatMap((s) => s.runs);
    const finished = runs.filter((r) => r.onTime !== null);
    return {
      active: live.filter((s) => !s.paused).length,
      paused: live.filter((s) => s.paused).length,
      dueThisWeek: live.filter((s) => !s.paused && s.nextDue <= week).length,
      onTimeRate: finished.length ? finished.filter((r) => r.onTime).length / finished.length : null,
      finished: finished.length,
      overdue: runs.filter((r) => r.onTime === false && !r.resolvedAt).length,
    };
  }, [data]);

  const header = (
    <>
      <p className="eyebrow">Preventive maintenance</p>
      <h1>Maintenance schedule</h1>
      <p className="lede">
        Recurring tasks like replacing HVAC filters or testing smoke detectors. When one comes due, it's filed as an incident
        at {data?.dueHour ?? 7} AM and assigned to whoever is on call, with the same 3-incident limit as any other incident.
      </p>
    </>
  );

  if (error) return <main className="page page-wide">{header}<p className="flash flash-error">{error.message}</p></main>;
  if (!data) return <main className="page page-wide">{header}<p className="muted">Loading schedules…</p></main>;

  return (
    <main className="page page-wide maintenance">
      {header}

      <div className="stat-row">
        <div className="stat"><span className="stat-value">{summary.active}</span><span className="stat-label">Active schedules{summary.paused ? ` · ${summary.paused} paused` : ''}</span></div>
        <div className="stat"><span className="stat-value">{summary.dueThisWeek}</span><span className="stat-label">Due in the next 7 days</span></div>
        <div className="stat">
          <span className="stat-value">{summary.onTimeRate == null ? '—' : `${Math.round(summary.onTimeRate * 100)}%`}</span>
          <span className="stat-label">Recent tasks done on time ({summary.finished})</span>
        </div>
        <div className={`stat ${summary.overdue ? 'stat-warn' : ''}`}><span className="stat-value">{summary.overdue}</span><span className="stat-label">Overdue right now</span></div>
      </div>

      {flash && <p className={`flash ${flash.ok ? 'flash-ok' : 'flash-error'}`} role="status">{flash.text}</p>}

      <div className="section-head">
        <label className="checkbox"><input type="checkbox" checked={showDeleted} onChange={(e) => setShowDeleted(e.target.checked)} /> <span>Show deleted schedules</span></label>
        {data.canManage && <button type="button" className="btn btn-small" onClick={() => setForm('new')}>New schedule</button>}
      </div>

      {data.schedules.length === 0 && (
        <p className="muted">No schedules yet.{data.canManage && ' Add the first one, for example "Replace HVAC filters every 90 days".'}</p>
      )}

      <div className="pm-list">
        {data.schedules.map((s) => {
          const sev = severityOf(s.severity);
          return (
            <article key={s._id} className={`pm-card ${s.active ? '' : 'pm-deleted'} ${s.paused ? 'pm-paused' : ''}`}>
              <header className="pm-card-head">
                <div>
                  <h2 className="pm-title">{s.title}</h2>
                  <p className="pm-meta">
                    {everyText(s.every, s.unit)} · {serviceLabel(s.service)} · {s.asset ? <Link to={`/assets/${s.asset._id}`}>{s.asset.name}</Link> : s.location}
                    {s.asset && <> · {s.location}</>}
                  </p>
                  <div className="tag-row">
                    {s.safetyCritical && <span className="tag tag-safety">Safety-critical · escalates</span>}
                    {sev && <span className={`severity severity-${sev.value}`}>{sev.label}</span>}
                    {s.paused && <span className="tag tag-muted">Paused</span>}
                    {!s.active && <span className="tag tag-deleted">Deleted</span>}
                  </div>
                </div>
                <div className="pm-next">
                  {s.active && !s.paused ? (
                    <>
                      <span className="pm-next-label">Next due</span>
                      <span className="pm-next-date">{longDate(s.nextDue)}</span>
                      <span className="muted pm-then">then {s.upcoming.slice(1).map(longDate).join(', ')}</span>
                    </>
                  ) : <span className="muted">{s.active ? 'Nothing will be filed while paused' : 'Deleted'}</span>}
                </div>
              </header>

              <p className="pm-desc">{s.description}</p>

              {s.runs.length > 0 ? (
                <table className="pm-runs">
                  <caption className="sr-only">Recent runs of {s.title}</caption>
                  <thead><tr><th scope="col">Due</th><th scope="col">Incident</th><th scope="col">Technician</th><th scope="col">Done</th><th scope="col">On time?</th></tr></thead>
                  <tbody>
                    {s.runs.map((r) => (
                      <tr key={r._id}>
                        <td>{r.due}</td>
                        <td><Link to={`/incidents/${r._id}/timeline`}>{formatStatus(r.status)}</Link></td>
                        <td>{r.assignedTo || <span className="muted">Unassigned</span>}</td>
                        <td>{r.resolvedAt ? formatDate(r.resolvedAt) : <span className="muted">—</span>}</td>
                        <td><OnTime run={r} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : <p className="muted pm-norun">Not run yet.</p>}

              {s.canManage && (
                <div className="pm-actions">
                  {s.active ? (
                    <>
                      <button type="button" className="btn btn-outline btn-small" disabled={busy} onClick={() => setForm(s)}>Edit</button>
                      <button type="button" className="btn btn-outline btn-small" disabled={busy} onClick={() => run(() => updateSchedule(s._id, { paused: !s.paused }))}>
                        {s.paused ? 'Resume' : 'Pause'}
                      </button>
                      <button type="button" className="btn btn-outline btn-small" disabled={busy} onClick={() => setConfirm(s)}>Delete</button>
                    </>
                  ) : (
                    <button type="button" className="btn btn-outline btn-small" disabled={busy} onClick={() => run(() => restoreSchedule(s._id))}>Restore</button>
                  )}
                </div>
              )}
            </article>
          );
        })}
      </div>

      <p className="admin-note">
        "On time" means the task was resolved within the target for its severity (Critical 4 hours, High 24 hours, Moderate 3 days, Low 7 days), the same targets as the Performance page.
      </p>

      {form && (
        <Modal title={form === 'new' ? 'New preventive maintenance schedule' : `Edit "${form.title}"`} onClose={() => setForm(null)} width={720}>
          <ScheduleForm
            initial={form === 'new' ? null : form}
            services={data.manageableServices}
            assets={assets}
            dueHour={data.dueHour}
            onSubmit={save}
            onCancel={() => setForm(null)}
            submitLabel={form === 'new' ? 'Add schedule' : 'Save changes'}
          />
        </Modal>
      )}
      {confirm && (
        <Modal title={`Delete "${confirm.title}"?`} onClose={() => setConfirm(null)} busy={busy}>
          <p>Nothing more will be filed for it. Incidents it already filed stay, and you can restore the schedule later.</p>
          <div className="modal-actions">
            <button type="button" className="btn btn-outline" onClick={() => setConfirm(null)} disabled={busy}>Cancel</button>
            <button type="button" className="btn btn-danger" disabled={busy} onClick={async () => { if (await run(() => deleteSchedule(confirm._id))) setConfirm(null); }}>
              {busy ? 'Deleting…' : 'Delete schedule'}
            </button>
          </div>
        </Modal>
      )}
    </main>
  );
}
