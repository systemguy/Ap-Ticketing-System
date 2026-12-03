import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import QRCode from 'qrcode';
import { createAsset, listAssets, restoreAsset, retireAsset } from '../../api/novel';
import { useServices } from '../../data/useServices';
import { serviceLabel } from '../../data/services';
import { ErrorList } from '../../components/Modal';

// The link a QR code opens: the report form with this asset filled in
const scanUrl = (code) => `${window.location.origin}/scan/${code}`;

function QrImage({ code, name }) {
  const [src, setSrc] = useState('');
  useEffect(() => { QRCode.toDataURL(scanUrl(code), { width: 160, margin: 1 }).then(setSrc); }, [code]);
  if (!src) return null;
  return <a href={src} download={`qr-${code}.png`} title={`Download the QR code for ${name}`}><img src={src} alt={`QR code for ${name}`} width={80} height={80} /></a>;
}

// Console tab: equipment with QR codes. Residents scan a code to report a problem with that
// exact asset; each asset keeps its repair history.
export default function AssetsPanel() {
  const { byTeam } = useServices();
  const services = Object.values(byTeam).flat();
  const [assets, setAssets] = useState([]);
  const [error, setError] = useState(null);
  const [flash, setFlash] = useState('');
  const [form, setForm] = useState({ name: '', service: '', location: '' });
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const load = useCallback(() => listAssets().then(setAssets).catch(setError), []);
  useEffect(() => { load(); }, [load]);

  async function act(fn, done) {
    setError(null);
    setFlash('');
    try {
      await fn();
      setFlash(done);
      await load();
    } catch (err) {
      setError(err);
    }
  }

  return (
    <section className="console-panel">
      <p className="lede">Every washer, elevator, gate or HVAC unit gets a QR code. Scanning it opens a report with the asset and its location filled in. Click a code to download it for printing.</p>
      {flash && <p className="flash flash-ok" role="status">{flash}</p>}
      <ErrorList error={error} />

      <form className="card inline-form" onSubmit={(e) => {
        e.preventDefault();
        act(() => createAsset({ ...form, service: form.service || services[0] }), `${form.name} added.`).then(() => setForm((f) => ({ ...f, name: '', location: '' })));
      }}>
        <input className="search-input" placeholder="Asset, e.g. Laundry washer #2" value={form.name} onChange={set('name')} aria-label="Asset name" />
        <select className="select-compact" value={form.service || services[0] || ''} onChange={set('service')} aria-label="Service">
          {services.map((s) => <option key={s} value={s}>{serviceLabel(s)}</option>)}
        </select>
        <input className="search-input" placeholder="Location, e.g. Building B laundry" value={form.location} onChange={set('location')} aria-label="Location" />
        <button type="submit" className="btn btn-small" disabled={!form.name.trim() || !form.location.trim()}>Add asset</button>
      </form>

      <div className="table-wrap">
        <table>
          <thead><tr><th>QR code</th><th>Asset</th><th>Service</th><th>Incidents</th><th></th></tr></thead>
          <tbody>
            {assets.map((a) => (
              <tr key={a._id} className={a.active ? '' : 'row-inactive'}>
                <td>{a.active ? <QrImage code={a.code} name={a.name} /> : <span className="muted">Retired</span>}<div className="mono muted">{a.code}</div></td>
                <td><Link to={`/assets/${a.code}`} className="person-name">{a.name}</Link><div className="muted">{a.location}</div></td>
                <td>{serviceLabel(a.service)}</td>
                <td>{a.incidents} total{a.openIncidents ? `, ${a.openIncidents} open` : ''}</td>
                <td className="actions-cell">
                  {a.active
                    ? <button type="button" className="btn btn-small btn-outline" onClick={() => act(() => retireAsset(a._id), `${a.name} retired.`)}>Retire</button>
                    : <button type="button" className="btn btn-small" onClick={() => act(() => restoreAsset(a._id), `${a.name} restored.`)}>Restore</button>}
                </td>
              </tr>
            ))}
            {!assets.length && <tr><td colSpan={5} className="muted">No assets yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  );
}
