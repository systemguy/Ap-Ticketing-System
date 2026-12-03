import { useEffect } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { getToken } from '../api/client';

// Where an asset's QR code points (/scan/CODE). Logged in: straight to the report form with the
// asset filled in. Logged out: log in first, then come back to that form.
export default function ScanPage() {
  const { code } = useParams();
  const navigate = useNavigate();
  useEffect(() => {
    if (getToken()) {
      navigate(`/tickets/new?asset=${encodeURIComponent(code)}`, { replace: true });
    } else {
      try { sessionStorage.setItem('pendingScan', code); } catch { /* ignore */ }
      navigate('/login', { replace: true });
    }
  }, [code, navigate]);
  return <main className="page"><p className="muted">Opening the report form…</p></main>;
}
