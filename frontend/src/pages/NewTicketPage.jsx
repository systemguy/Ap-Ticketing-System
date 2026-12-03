import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { lookupAsset } from '../api/novel';
import { ErrorList } from '../components/Modal';
import TicketForm from '../components/TicketForm';
import { createTicket } from '../api/tickets';
import { timed } from '../api/metrics';
import { useSession } from '../context/SessionContext';

// "Report an issue": open to every logged-in user, so residents can file tickets
// without the team queue page.
export default function NewTicketPage() {
  const navigate = useNavigate();
  const { logout } = useSession();
  // ?asset=CODE when the resident scanned an asset's QR code
  const [params] = useSearchParams();
  const code = params.get('asset');
  const [asset, setAsset] = useState(null);
  const [assetError, setAssetError] = useState(null);
  useEffect(() => {
    if (code) lookupAsset(code).then(setAsset).catch(setAssetError);
  }, [code]);

  async function submit(payload) {
    try {
      const body = asset ? { ...payload, assetCode: asset.code } : payload;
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

  return (
    <main className="page">
      <p className="eyebrow">New ticket</p>
      <h1>Report an Issue</h1>
      <p className="lede">Tell us what's wrong and where. You can follow the ticket from your profile.</p>
      {assetError && <ErrorList error={assetError} />}
      {asset && (
        <p className="flash flash-ok" role="status">
          Reporting a problem with <b>{asset.name}</b> ({asset.location}). The service and location are filled in for you.
        </p>
      )}
      {(!code || asset || assetError) && (
        <div className="card">
          <TicketForm
            key={asset?.code || 'blank'}
            prefill={asset ? { service: asset.service, unit: asset.location } : null}
            onSubmit={submit}
            onCancel={() => navigate(-1)}
            submitLabel="Submit ticket"
          />
        </div>
      )}
    </main>
  );
}
