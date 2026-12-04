import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import TicketForm from '../components/TicketForm';
import { createTicket } from '../api/tickets';
import { scanAsset } from '../api/assets';
import { timed } from '../api/metrics';
import { useSession } from '../context/SessionContext';

// "Report an issue": open to every logged-in user, so residents can file tickets
// without the team queue page.
// Sprint 5: /tickets/new?asset=<code> (where scanning a QR label lands) fills in the equipment,
// its service and its location, and files the incident against that equipment.
export default function NewTicketPage() {
  const navigate = useNavigate();
  const { logout } = useSession();
  const [params, setParams] = useSearchParams();
  const code = params.get('asset');
  const [scan, setScan] = useState(code ? { loading: true } : null); // { loading } | { asset, service } | { error }

  useEffect(() => {
    if (!code) {
      setScan(null);
      return undefined;
    }
    let live = true;
    setScan({ loading: true });
    scanAsset(code)
      .then((res) => live && setScan(res))
      .catch((err) => {
        if (!live) return;
        if (err.status === 401) {
          logout();
          navigate('/login', { replace: true, state: { from: { pathname: '/tickets/new', search: `?asset=${code}` } } });
          return;
        }
        setScan({ error: err.message });
      });
    return () => { live = false; };
  }, [code, logout, navigate]);

  const asset = scan?.asset && !scan.error ? scan.asset : null;

  async function submit(payload) {
    try {
      const body = asset ? { ...payload, assetId: asset._id } : payload;
      const { ticket, assignment } = await timed('submit', () => createTicket(body));
      // Tell the reporter who has the ticket now
      const flash = assignment?.to
        ? `Ticket submitted. ${assignment.to.name} is on call for ${assignment.team} and has been notified.`
        : `Ticket submitted. ${assignment?.reason || 'Nobody is on call for it right now'}, so it's waiting in the team queue and will escalate if nobody acknowledges it.`;
      // Straight to the new ticket's timeline, or the profile if the id didn't come back
      navigate(ticket?._id ? `/incidents/${ticket._id}/timeline` : '/profile', { state: { flash } });
    } catch (err) {
      if (err.status === 401) {
        logout();
        navigate('/login', { replace: true });
        return;
      }
      throw err; // TicketForm shows the message and keeps the form filled in
    }
  }

  const dropAsset = () => setParams({}, { replace: true });

  return (
    <main className="page">
      <p className="eyebrow">New ticket</p>
      <h1>Report an Issue</h1>
      <p className="lede">Tell us what's wrong and where. You can follow the ticket from your profile.</p>

      {scan?.loading && <p className="muted">Looking up the equipment…</p>}
      {scan?.error && (
        <div className="scan-error" role="alert">
          <b>That code didn't work.</b> {scan.error}
          <div><button type="button" className="btn btn-outline btn-small" onClick={dropAsset}>Report without the code</button></div>
        </div>
      )}
      {asset && (
        <div className="asset-banner">
          <div>
            <span className="eyebrow">Equipment</span>
            <p className="asset-banner-name">{asset.name} <span className="muted">· {asset.kind}</span></p>
            <p className="asset-banner-where">{asset.location} · code <span className="mono">{asset.code}</span></p>
          </div>
          <button type="button" className="btn btn-outline btn-small" onClick={dropAsset}>Not this equipment</button>
        </div>
      )}

      {!scan?.loading && !scan?.error && (
        <div className="card">
          <TicketForm
            key={asset?._id || 'plain'}
            prefill={asset ? { service: scan.service?.name || asset.service, unit: asset.location } : null}
            onSubmit={submit}
            onCancel={() => navigate(-1)}
            submitLabel="Submit ticket"
          />
        </div>
      )}
      {asset && (
        <p className="field-hint">
          Filing against this equipment adds the report to its <Link to={`/assets/${asset._id}`}>repair history</Link>.
        </p>
      )}
    </main>
  );
}
