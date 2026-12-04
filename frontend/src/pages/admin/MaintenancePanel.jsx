import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { createTask, deleteTask, listTasks, restoreTask, runTask } from '../../api/novel';
import { useServices } from '../../data/useServices';
import { serviceLabel } from '../../data/services';
import { ErrorList } from '../../components/Modal';
import { formatStatus } from '../../utils/incidents';

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(new Date());

// Console tab: recurring maintenance tasks. When one is due, an incident is filed for it
// automatically and assigned through the on-call rotation.
export default function MaintenancePanel() {
  const { byTeam } = useServices();
  const services = Object.values(byTeam).flat();
  const [tasks, setTasks] = useState([]);
  const [error, setError] = useState(null);
  const [flash, setFlash] = useState('');
  const [form, setForm] = useState({ title: '', service: '', everyDays: 90, firstDue: today(), safetyCritical: false, location: '' });
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));

  const load = useCallback(() => listTasks().then(setTasks).catch(setError), []);
  useEffect(() => { load(); }, [load]);

  async function act(fn, done) {
    setError(null);
    setFlash('');
    try {
      const res = await fn();
      setFlash(done(res));
      await load();
    } catch (err) {
      setError(err);
    }
  }

  return (
    <section className="console-panel">
      <p className="lede">Recurring tasks, like HVAC filters every 90 days or yearly smoke detector checks. When one is due, an incident is filed and goes to whoever is on call. Safety-critical tasks are filed as Critical, so they escalate fast.</p>
      {flash && <p className="flash flash-ok" role="status">{flash}</p>}
      <ErrorList error={error} />

      <form className="card inline-form" onSubmit={(e) => {
        e.preventDefault();
        act(() => createTask({ ...form, service: form.service || services[0], everyDays: Number(form.everyDays) }), () => 'Task added.')
          .then(() => setForm((f) => ({ ...f, title: '' })));
      }}>
        <input className="search-input" placeholder="Task, e.g. Replace HVAC filters" value={form.title} onChange={set('title')} aria-label="Task title" />
        <select className="select-compact" value={form.service || services[0] || ''} onChange={set('service')} aria-label="Service">
          {services.map((s) => <option key={s} value={s}>{serviceLabel(s)}</option>)}
        </select>
        <label>Every <input type="number" min={1} max={730} value={form.everyDays} onChange={set('everyDays')} style={{ width: 70 }} /> days</label>
        <label>First due <input type="date" value={form.firstDue} onChange={set('firstDue')} /></label>
        <input className="search-input" placeholder="Location (optional)" value={form.location} onChange={set('location')} aria-label="Location" />
        <label><input type="checkbox" checked={form.safetyCritical} onChange={set('safetyCritical')} /> Safety-critical</label>
        <button type="submit" className="btn btn-small" disabled={!form.title.trim()}>Add task</button>
      </form>

      <div className="table-wrap">
        <table>
          <thead><tr><th>Task</th><th>Service</th><th>Every</th><th>Next due</th><th>Last incident</th><th></th></tr></thead>
          <tbody>
            {tasks.map((t) => (
              <tr key={t._id} className={t.active ? '' : 'row-inactive'}>
                <td><span className="person-name">{t.title}</span>{t.safetyCritical && <span className="pill pill-warn" style={{ marginLeft: 8 }}>Safety-critical</span>}<div className="muted">{t.location}</div></td>
                <td>{serviceLabel(t.service)}</td>
                <td>{t.everyDays} days</td>
                <td>{t.active ? t.nextDueDay : <span className="muted">Deleted</span>}</td>
                <td>{t.lastTicket ? <Link to={`/incidents/${t.lastTicket._id}/timeline`}>{formatStatus(t.lastTicket.status)}</Link> : <span className="muted">None yet</span>}</td>
                <td className="actions-cell">
                  {t.active ? (
                    <>
                      <button type="button" className="btn btn-small" onClick={() => act(() => runTask(t._id), (r) => `Filed: ${r.ticket?.title ?? t.title}.`)}>File now</button>
                      <button type="button" className="btn btn-small btn-outline" onClick={() => act(() => deleteTask(t._id), () => `${t.title} deleted.`)}>Delete</button>
                    </>
                  ) : (
                    <button type="button" className="btn btn-small" onClick={() => act(() => restoreTask(t._id), () => `${t.title} restored.`)}>Restore</button>
                  )}
                </td>
              </tr>
            ))}
            {!tasks.length && <tr><td colSpan={6} className="muted">No maintenance tasks yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  );
}
