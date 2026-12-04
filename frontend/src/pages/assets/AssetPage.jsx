import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { getAsset, listAssets, restoreAsset, retireAsset, scanUrl, updateAsset } from '../../api/assets';
import { useSession } from '../../context/SessionContext';
import { serviceLabel } from '../../data/services';
import { severityOf } from '../../data/severity';
import { formatDate, formatStatus } from '../../utils/incidents';
import Modal from '../../components/Modal';
import QrCode from '../../components/QrCode';
import StarRating from '../../components/StarRating';
import AssetForm from './AssetForm';
import '../admin/Admin.css';
import './Assets.css';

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

// A plain-words hint for "repair or replace?", from the history. Thresholds are a starting point
// for the manager's judgement, not a rule.
function verdict(stats) {
  const reasons = [];
  if (stats.lastYear >= 4) reasons.push(`${stats.lastYear} repairs in the last 12 months`);
  if (stats.reopens >= 2) reasons.push(`fixes were reopened ${stats.reopens} times`);
  if (stats.averageRating != null && stats.averageRating < 3 && stats.repairs >= 2) reasons.push(`residents rate the fixes ${stats.averageRating.toFixed(1)} out of 5`);
  if (reasons.length) return { tone: 'warn', text: `Worth considering a replacement: ${reasons.join(', ')}.` };
  if (stats.repairs === 0) return { tone: 'ok', text: 'No repairs on record.' };
  return { tone: 'ok', text: `Repairs look routine: ${stats.lastYear} in the last 12 months.` };
}

const every = (s) => `Every ${s.every} ${s.every === 1 ? s.unit.replace(/s$/, '') : s.unit}`;

// Sprint 5: one piece of equipment, its QR code and its full repair history.
export default function AssetPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { logout, canSeeQueue, isAuditor } = useSession();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [flash, setFlash] = useState(null);
  const [editing, setEditing] = useState(false);
  const [kinds, setKinds] = useState(null);
  const [allowed, setAllowed] = useState(null);
  const [confirm, setConfirm] = useState(null); // 'retire' | 'restore'
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await getAsset(id));
      setError(null);
    } catch (err) {
      if (err.status === 401) {
        logout();
        navigate('/login', { replace: true });
        return;
      }
      setError(err);
    }
  }, [id, logout, navigate]);

  useEffect(() => { load(); }, [load]);

  async function startEdit() {
    if (!kinds) {
      const list = await listAssets();
      setKinds(list.kinds);
      setAllowed(list.manageableServices);
    }
    setEditing(true);
  }

  async function save(fields) {
    const res = await updateAsset(id, fields);
    setEditing(false);
    setFlash({ ok: true, text: res.message });
    await load();
  }

  async function runConfirm() {
    setBusy(true);
    try {
      const res = confirm === 'retire' ? await retireAsset(id) : await restoreAsset(id);
      setFlash({ ok: true, text: res.message });
      setConfirm(null);
      await load();
    } catch (err) {
      setFlash({ ok: false, text: err.message });
      setConfirm(null);
    } finally {
      setBusy(false);
    }
  }

  const back = canSeeQueue || isAuditor ? <Link to="/assets" className="pf-back">← All equipment</Link> : <Link to="/profile" className="pf-back">← My incidents</Link>;

  if (error) return <main className="page page-wide">{back}<p className="flash flash-error">{error.message}</p></main>;
  if (!data) return <main className="page page-wide"><p className="muted">Loading equipment…</p></main>;

  const { asset, stats, history, schedules, canManage } = data;
  const v = verdict(stats);

  return (
    <main className="page page-wide asset-page">
      {back}

      <header className="asset-head">
        <div className="asset-head-text">
          <p className="eyebrow">{asset.kind}</p>
          <h1>{asset.name} {!asset.active && <span className="pill pill-off">Retired</span>}</h1>
          <dl className="pf-facts">
            <div><dt>Location</dt><dd>{asset.location}</dd></div>
            <div><dt>Service</dt><dd>{serviceLabel(asset.service)}</dd></div>
            <div><dt>Code</dt><dd className="mono">{asset.code}</dd></div>
            {asset.installedOn && <div><dt>Installed</dt><dd>{asset.installedOn}</dd></div>}
          </dl>
          {asset.notes && <p className="asset-notes">{asset.notes}</p>}
          <div className="form-actions">
            {asset.active && <Link className="btn" to={`/tickets/new?asset=${asset.code}`}>Report a problem with it</Link>}
            {canManage && asset.active && <button type="button" className="btn btn-outline" onClick={startEdit}>Edit</button>}
            {canManage && (asset.active
              ? <button type="button" className="btn btn-outline" onClick={() => setConfirm('retire')}>Retire</button>
              : <button type="button" className="btn btn-outline" onClick={() => setConfirm('restore')}>Put back in service</button>)}
          </div>
        </div>
        {asset.active && (
          <figure className="asset-qr">
            <QrCode value={scanUrl(asset.code)} size={168} label={`QR code for ${asset.name}`} />
            <figcaption>
              Scan to report a problem
              <Link className="btn btn-outline btn-small" to={`/assets/labels?ids=${asset._id}`}>Print label</Link>
            </figcaption>
          </figure>
        )}
      </header>

      {flash && <p className={`flash ${flash.ok ? 'flash-ok' : 'flash-error'}`} role="status">{flash.text}</p>}

      <section className="admin-section" aria-labelledby="record-heading">
        <h2 id="record-heading">Repair record</h2>
        <div className="stat-row asset-stats">
          <div className="stat"><span className="stat-value">{stats.repairs}</span><span className="stat-label">Repairs, all time</span></div>
          <div className={`stat ${stats.lastYear >= 4 ? 'stat-warn' : ''}`}><span className="stat-value">{stats.lastYear}</span><span className="stat-label">Repairs, last 12 months</span></div>
          <div className="stat"><span className="stat-value asset-stat-small">{duration(stats.meanResolveMinutes)}</span><span className="stat-label">Average time to fix</span></div>
          <div className="stat">
            <span className="stat-value asset-stat-small">{stats.averageRating == null ? '—' : stats.averageRating.toFixed(1)}</span>
            <span className="stat-label">Average rating · {stats.reopens} reopen{stats.reopens === 1 ? '' : 's'}</span>
          </div>
        </div>
        <p className={`asset-verdict asset-verdict-${v.tone}`}>{v.text}{stats.preventive ? ` ${stats.preventive} preventive maintenance visit${stats.preventive === 1 ? '' : 's'} on record.` : ''}</p>
      </section>

      {schedules.length > 0 && (
        <section className="admin-section" aria-labelledby="pm-heading">
          <h2 id="pm-heading">Preventive maintenance</h2>
          <ul className="asset-schedules">
            {schedules.map((s) => (
              <li key={s._id}>
                <b>{s.title}</b> · {every(s)} · {s.paused ? 'paused' : `next due ${s.nextDue}`}
                {s.safetyCritical && <span className="tag tag-safety">Safety-critical</span>}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="admin-section" aria-labelledby="history-heading">
        <h2 id="history-heading">History</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">Filed</th>
                <th scope="col">Incident</th>
                <th scope="col">Severity</th>
                <th scope="col">Status</th>
                <th scope="col">Fixed</th>
                {history.some((h) => h.assignedTo !== undefined) && <th scope="col">Technician</th>}
                <th scope="col">Rating</th>
              </tr>
            </thead>
            <tbody>
              {history.length === 0 && <tr><td colSpan={7} className="muted">Nothing has been reported for this equipment yet.</td></tr>}
              {history.map((h) => {
                const sev = severityOf(h.severity);
                return (
                  <tr key={h._id} className={h.deleted ? 'row-inactive' : ''}>
                    <td>{formatDate(h.createdAt)}</td>
                    <td>
                      {h.canOpen ? <Link to={`/incidents/${h._id}/timeline`}>{h.title}</Link> : h.title}
                      <div className="tag-row">
                        {h.preventive && <span className="tag tag-preventive">Preventive</span>}
                        {h.reopenCount > 0 && <span className="tag tag-reopened">Reopened {h.reopenCount}×</span>}
                        {h.deleted && <span className="tag tag-deleted">Deleted</span>}
                      </div>
                    </td>
                    <td>{sev ? <span className={`severity severity-${sev.value}`}>{sev.label}</span> : '—'}</td>
                    <td><span className={`status status-${String(h.status).toLowerCase()}`}>{formatStatus(h.status)}</span></td>
                    <td>{h.resolvedAt ? formatDate(h.resolvedAt) : <span className="muted">—</span>}</td>
                    {h.assignedTo !== undefined && <td>{h.assignedTo || <span className="muted">Unassigned</span>}</td>}
                    <td>{h.rating ? <StarRating value={h.rating} readOnly /> : <span className="muted">—</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {editing && kinds && (
        <Modal title={`Edit ${asset.name}`} onClose={() => setEditing(false)} width={680}>
          <AssetForm initial={asset} kinds={kinds} services={allowed} onSubmit={save} onCancel={() => setEditing(false)} submitLabel="Save changes" />
        </Modal>
      )}
      {confirm && (
        <Modal title={confirm === 'retire' ? `Retire ${asset.name}?` : `Put ${asset.name} back in service?`} onClose={() => setConfirm(null)} busy={busy}>
          <p>
            {confirm === 'retire'
              ? 'Its QR code will stop opening new reports (scanning it explains that the equipment was retired). Its history stays, and you can put it back in service later.'
              : 'Its QR code will open new reports again, with the same code, so existing labels keep working.'}
          </p>
          <div className="modal-actions">
            <button type="button" className="btn btn-outline" onClick={() => setConfirm(null)} disabled={busy}>Cancel</button>
            <button type="button" className={`btn ${confirm === 'retire' ? 'btn-danger' : ''}`} onClick={runConfirm} disabled={busy}>
              {busy ? 'Saving…' : confirm === 'retire' ? 'Retire it' : 'Put back in service'}
            </button>
          </div>
        </Modal>
      )}
    </main>
  );
}
