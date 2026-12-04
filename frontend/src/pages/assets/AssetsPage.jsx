import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { createAsset, listAssets, scanUrl } from '../../api/assets';
import { useSession } from '../../context/SessionContext';
import { serviceLabel } from '../../data/services';
import QrCode from '../../components/QrCode';
import AssetForm from './AssetForm';
import '../admin/Admin.css';
import './Assets.css';

// Sprint 5: every piece of equipment with a QR code. Staff, admins and auditors can look;
// admins and team leads add equipment and print labels.
export default function AssetsPage() {
  const navigate = useNavigate();
  const { logout } = useSession();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [flash, setFlash] = useState(null);
  const [adding, setAdding] = useState(false);
  const [showRetired, setShowRetired] = useState(false);
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState('');

  const load = useCallback(async () => {
    try {
      setData(await listAssets(showRetired));
      setError(null);
    } catch (err) {
      if (err.status === 401) {
        logout();
        navigate('/login', { replace: true });
        return;
      }
      setError(err);
    }
  }, [showRetired, logout, navigate]);

  useEffect(() => { load(); }, [load]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data?.assets || []).filter((a) => (!kind || a.kind === kind)
      && (!q || [a.name, a.location, a.code, a.service].some((x) => String(x).toLowerCase().includes(q))));
  }, [data, query, kind]);

  async function add(fields) {
    const res = await createAsset(fields);
    setAdding(false);
    setFlash(res.message);
    await load();
  }

  const header = (
    <>
      <p className="eyebrow">QR codes</p>
      <h1>Equipment</h1>
      <p className="lede">
        Every washer, elevator, gate and HVAC unit with a QR label. Scanning a label opens a report with the equipment and
        its location filled in, and each one keeps its full repair history.
      </p>
    </>
  );

  if (error) return <main className="page page-wide">{header}<p className="flash flash-error">{error.message}</p></main>;
  if (!data) return <main className="page page-wide">{header}<p className="muted">Loading equipment…</p></main>;

  const printIds = shown.filter((a) => a.active).map((a) => a._id);

  return (
    <main className="page page-wide assets">
      {header}
      {flash && <p className="flash flash-ok" role="status">{flash}</p>}

      <div className="section-head">
        <div className="people-tools">
          <input className="search-input" type="search" placeholder="Search name, location or code" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search equipment" />
          <select className="search-input" value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Kind">
            <option value="">Every kind</option>
            {data.kinds.map((k) => <option key={k} value={k}>{k}</option>)}
          </select>
          <label className="checkbox"><input type="checkbox" checked={showRetired} onChange={(e) => setShowRetired(e.target.checked)} /> <span>Show retired</span></label>
        </div>
        <div className="people-tools">
          {printIds.length > 0 && (
            <Link className="btn btn-outline btn-small" to={`/assets/labels?ids=${printIds.join(',')}`}>
              Print {printIds.length === data.assets.filter((a) => a.active).length ? 'all' : printIds.length} label{printIds.length === 1 ? '' : 's'}
            </Link>
          )}
          {data.canManage && !adding && <button type="button" className="btn btn-small" onClick={() => setAdding(true)}>Add equipment</button>}
        </div>
      </div>

      {adding && (
        <div className="card asset-add">
          <h2>Add equipment</h2>
          <AssetForm kinds={data.kinds} services={data.manageableServices} onSubmit={add} onCancel={() => setAdding(false)} submitLabel="Add and make its QR code" />
        </div>
      )}

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th scope="col"><span className="sr-only">QR code</span></th>
              <th scope="col">Equipment</th>
              <th scope="col">Location</th>
              <th scope="col">Service</th>
              <th scope="col" className="num">Incidents</th>
              <th scope="col">Status</th>
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 && (
              <tr><td colSpan={6} className="muted">{data.assets.length ? 'Nothing matches those filters.' : 'No equipment yet. Add the first piece to make its QR code.'}</td></tr>
            )}
            {shown.map((a) => (
              <tr key={a._id} className={a.active ? '' : 'row-inactive'}>
                <td className="qr-cell"><QrCode value={scanUrl(a.code)} size={48} label={`QR code for ${a.name}`} /></td>
                <td>
                  <Link to={`/assets/${a._id}`} className="person-name">{a.name}</Link>
                  <div className="muted asset-sub">{a.kind} · <span className="mono">{a.code}</span></div>
                </td>
                <td>{a.location}</td>
                <td>{serviceLabel(a.service)}</td>
                <td className="num">
                  {a.incidents}
                  {a.openIncidents > 0 && <div className="asset-open">{a.openIncidents} open</div>}
                </td>
                <td>{a.active ? <span className="pill pill-ok">In service</span> : <span className="pill pill-off">Retired</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </main>
  );
}
