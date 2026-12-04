import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { listAssets, scanUrl } from '../../api/assets';
import QrCode from '../../components/QrCode';
import './Assets.css';

// Sprint 5: a sheet of QR labels to print and stick on equipment. ?ids=a,b,c picks which ones;
// without it, every piece of equipment in service.
export default function LabelsPage() {
  const [params] = useSearchParams();
  const [assets, setAssets] = useState(null);
  const [error, setError] = useState(null);
  const ids = (params.get('ids') || '').split(',').filter(Boolean);

  useEffect(() => {
    listAssets()
      .then((d) => setAssets(d.assets.filter((a) => a.active && (!ids.length || ids.includes(a._id)))))
      .catch(setError);
  }, [params]); // eslint-disable-line react-hooks/exhaustive-deps

  if (error) return <main className="page"><p className="flash flash-error">{error.message}</p></main>;
  if (!assets) return <main className="page"><p className="muted">Preparing labels…</p></main>;

  return (
    <main className="page page-wide labels-page">
      <div className="no-print">
        <Link to="/assets" className="pf-back">← All equipment</Link>
        <h1>QR labels</h1>
        <p className="lede">
          {assets.length} label{assets.length === 1 ? '' : 's'}. Print on sticker paper or plain paper and tape it on. Each label
          links to {window.location.host}/scan/&lt;code&gt;, and the code is printed underneath in case a label gets damaged.
        </p>
        <button type="button" className="btn" onClick={() => window.print()}>Print</button>
      </div>
      <div className="label-sheet">
        {assets.map((a) => (
          <div key={a._id} className="label">
            <QrCode value={scanUrl(a.code)} size={128} label={`QR code for ${a.name}`} />
            <div className="label-text">
              <span className="label-cta">Something wrong? Scan to report it.</span>
              <span className="label-name">{a.name}</span>
              <span className="label-where">{a.location}</span>
              <span className="label-code">{a.code}</span>
            </div>
          </div>
        ))}
      </div>
    </main>
  );
}
