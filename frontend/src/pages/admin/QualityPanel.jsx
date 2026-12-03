import { useEffect, useState } from 'react';
import { getQuality } from '../../api/novel';

// Closure confirmation results (novel feature): per technician, how many fixes residents
// reopened and the average 1-5 rating. Shown under Analytics.
export default function QualityPanel() {
  const [data, setData] = useState(null);
  useEffect(() => { getQuality().then(setData).catch(() => setData({ technicians: [] })); }, []);
  if (!data) return null;
  return (
    <section className="admin-section console-panel" aria-labelledby="quality-heading">
      <div className="section-head">
        <h2 id="quality-heading">Fix quality (resident confirmation)</h2>
        <span className="muted">Reopen rate overall: {data.reopenRate == null ? '—' : `${data.reopenRate}%`}</span>
      </div>
      <div className="table-wrap">
        <table>
          <thead><tr><th>Technician</th><th>Resolved</th><th>Reopened by resident</th><th>Confirmed fixed</th><th>Average rating</th></tr></thead>
          <tbody>
            {data.technicians.map((t) => (
              <tr key={t._id}>
                <td>{t.name}</td>
                <td>{t.resolved}</td>
                <td>{t.reopened}</td>
                <td>{t.confirmed}</td>
                <td>{t.avgRating == null ? <span className="muted">No ratings</span> : `${t.avgRating} / 5 (${t.ratings})`}</td>
              </tr>
            ))}
            {!data.technicians.length && <tr><td colSpan={5} className="muted">Nothing resolved yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  );
}
