import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { assetHistory } from '../api/novel';
import { ErrorList } from '../components/Modal';
import { serviceLabel } from '../data/services';
import { formatDate, formatStatus, nameOf } from '../utils/incidents';

// One asset's repair history (its team, its lead, admins and auditors)
export default function AssetHistoryPage() {
  const { code } = useParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => { assetHistory(code).then(setData).catch(setError); }, [code]);

  if (error) return <main className="page"><h1>Asset history</h1><ErrorList error={error} /></main>;
  if (!data) return <main className="page"><p className="muted">Loading…</p></main>;
  const { asset, incidents } = data;
  return (
    <main className="page page-wide">
      <p className="eyebrow">Asset · {asset.code}{asset.active ? '' : ' · retired'}</p>
      <h1>{asset.name}</h1>
      <p className="lede">{serviceLabel(asset.service)} · {asset.location} · {incidents.length} incident{incidents.length === 1 ? '' : 's'} on record</p>
      <div className="table-wrap">
        <table>
          <thead><tr><th>Filed</th><th>Issue</th><th>Status</th><th>Handled by</th></tr></thead>
          <tbody>
            {incidents.map((t) => (
              <tr key={t._id} className={t.active === false ? 'row-deleted' : ''}>
                <td className="nowrap">{formatDate(t.createdAt)}</td>
                <td><Link to={`/incidents/${t._id}/timeline`}>{t.title}</Link></td>
                <td>{formatStatus(t.status)}</td>
                <td>{nameOf(t.assignedTo) || <span className="muted">Unassigned</span>}</td>
              </tr>
            ))}
            {!incidents.length && <tr><td colSpan={4} className="muted">No incidents yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </main>
  );
}
