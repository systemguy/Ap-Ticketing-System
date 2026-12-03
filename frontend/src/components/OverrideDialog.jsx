import { useEffect, useState } from 'react';
import { getOverrideOptions, overrideTicket } from '../api/tickets';
import Modal, { ErrorList } from './Modal';
import { formatStatus } from '../utils/incidents';

const KEEP = '__keep__';
const NOBODY = '__nobody__';

// Admin or team lead override: force any status and/or give the incident to anyone who can
// work it. A reason is required; the backend writes it to the timeline.
// onDone(message) runs after a successful save.
export default function OverrideDialog({ ticketId, onClose, onDone }) {
  const [options, setOptions] = useState(null);
  const [status, setStatus] = useState(KEEP);
  const [assignTo, setAssignTo] = useState(KEEP);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    getOverrideOptions(ticketId).then(setOptions).catch(setError);
  }, [ticketId]);

  const changes = status !== KEEP || assignTo !== KEEP;
  const canSave = changes && reason.trim() && !busy;

  async function save(e) {
    e.preventDefault();
    if (!canSave) return;
    setBusy(true);
    setError(null);
    const body = { reason: reason.trim() };
    if (status !== KEEP) body.status = status;
    if (assignTo !== KEEP) body.assignTo = assignTo === NOBODY ? null : assignTo;
    try {
      const res = await overrideTicket(ticketId, body);
      onDone(res.message);
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }

  return (
    <Modal title="Override this incident" onClose={onClose} busy={busy}>
      {!options && !error && <p className="muted">Loading…</p>}
      {options && !options.canOverride && <p>Only an admin or this team’s lead can override it.</p>}
      {options?.canOverride && (
        <form onSubmit={save} className="override-form">
          <p className="muted">
            Overrides skip the normal rules. Now: <b>{formatStatus(options.current.status)}</b>.
          </p>
          <label htmlFor="override-status">Status</label>
          <select id="override-status" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value={KEEP}>Keep {formatStatus(options.current.status)}</option>
            {options.statuses.map((s) => <option key={s} value={s}>{formatStatus(s)}</option>)}
          </select>

          <label htmlFor="override-assignee">Assigned to</label>
          <select id="override-assignee" value={assignTo} onChange={(e) => setAssignTo(e.target.value)}>
            <option value={KEEP}>Keep who has it now</option>
            <option value={NOBODY}>Nobody (unassign)</option>
            {options.people.map((p) => (
              <option key={p._id} value={p._id}>{p.name}{p.admin ? ' (admin)' : p.team ? ` (${p.team})` : ''}</option>
            ))}
          </select>

          <label htmlFor="override-reason">Reason (required)</label>
          <textarea
            id="override-reason"
            rows={3}
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Why are you overriding? This goes on the timeline."
          />
          <ErrorList error={error} />
          <div className="modal-actions">
            <button type="button" className="btn btn-outline" onClick={onClose} disabled={busy}>Cancel</button>
            <button type="submit" className="btn" disabled={!canSave}>{busy ? 'Saving…' : 'Save override'}</button>
          </div>
        </form>
      )}
      {error && !options && <ErrorList error={error} />}
    </Modal>
  );
}
