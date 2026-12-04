import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { scanAsset } from '../../api/assets';
import { useSession } from '../../context/SessionContext';

// Sprint 5: where a QR label points (/scan/<code>). Login comes first (the route is protected, and
// the login page brings you back here). A valid code goes straight to "Report an issue" with the
// equipment filled in. An unknown or retired code shows why, and files nothing.
export default function ScanPage() {
  const { code } = useParams();
  const navigate = useNavigate();
  const { logout } = useSession();
  const [error, setError] = useState(null);

  useEffect(() => {
    let live = true;
    scanAsset(code)
      .then(() => live && navigate(`/tickets/new?asset=${encodeURIComponent(code.toUpperCase())}`, { replace: true }))
      .catch((err) => {
        if (!live) return;
        if (err.status === 401) {
          logout();
          navigate('/login', { replace: true, state: { from: { pathname: `/scan/${code}` } } });
          return;
        }
        setError({ status: err.status, text: err.message });
      });
    return () => { live = false; };
  }, [code, navigate, logout]);

  if (!error) return <main className="page page-narrow"><p className="muted">Opening the equipment…</p></main>;
  return (
    <main className="page page-narrow">
      <p className="eyebrow">QR code {String(code).toUpperCase()}</p>
      <h1>{error.status === 410 ? 'This equipment was retired' : "We couldn't find that equipment"}</h1>
      <div className="scan-error" role="alert">{error.text}</div>
      <div className="form-actions">
        <Link to="/tickets/new" className="btn">Report an issue without the code</Link>
        <Link to="/" className="btn btn-outline">Home</Link>
      </div>
    </main>
  );
}
