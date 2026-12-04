import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { addComment, changeStatus, confirmFix, getTicket, rateIncident, reassignTicket, reopenIncident } from '../api/tickets';
import { timed } from '../api/metrics';
import { useSession } from '../context/SessionContext';
import Modal from '../components/Modal';
import StarRating from '../components/StarRating';
import { severityOf } from '../data/severity';
import { formatTime } from '../data/shifts';
import { formatDate, formatStatus, nameOf } from '../utils/incidents';
import './Profile.css';

const COMMENT_MAX = 1000;
const REASON_MIN = 10;

// Button text for each status a solver can move the ticket to
const ACTION_LABELS = {
  Acknowledged: 'Acknowledge',
  Investigating: 'Start investigating',
  Resolved: 'Mark resolved',
  Closed: 'Close ticket',
  Open: 'Reopen',
};

// Moves that are hard to undo ask first. Reopening also needs a reason, which
// goes on the timeline as a staff note so everyone can see why it came back.
const CONFIRM = {
  Resolved: {
    title: 'Mark this ticket resolved?',
    body: 'The reporter will see it as resolved and it moves to the closed list. You can still reopen it later.',
    confirm: 'Mark resolved',
  },
  Closed: {
    title: 'Close this ticket for the reporter?',
    body: "Normally the reporter confirms the fix, or it closes on its own 72 hours after it was resolved. Close it now only if the reporter can't answer (for example, their account was deleted).",
    confirm: 'Close ticket',
  },
  Open: {
    title: 'Reopen this ticket?',
    body: 'This moves the ticket back to Open and restarts its lifecycle. Your reason is added to the timeline as a staff note.',
    confirm: 'Reopen ticket',
    needsReason: true,
  },
};

// Turns one timeline event into a readable sentence. Read-only by design:
// events are written by the backend whenever the incident changes.
function describe(event) {
  const actor = nameOf(event.actor) || 'System';
  switch (event.type) {
    case 'created':
      return `${actor} filed this incident`;
    case 'status_change':
      if (event.to === 'Open') return `${actor} reopened this incident (it was ${formatStatus(event.from)})`;
      return `${actor} changed status from ${formatStatus(event.from)} to ${formatStatus(event.to)}`;
    case 'assignment_change': {
      const from = nameOf(event.from);
      const to = nameOf(event.to);
      if (!from && to) return to === actor ? `${actor} assigned this to themselves` : `${actor} assigned this to ${to}`;
      if (from && !to) return `${actor} unassigned ${from}`;
      return `${actor} reassigned this from ${from} to ${to}`;
    }
    case 'edited':
      return `${actor} edited the ${event.fields?.length ? event.fields.join(', ') : 'details'}`;
    case 'comment':
      return `${actor} commented`;
    case 'note':
      return `${actor} added a staff note`;
    case 'auto_assigned':
      // Added when the ticket is filed
      return event.to
        ? `Assigned automatically to ${nameOf(event.to)}, ${event.comment ? `the ${event.comment}` : 'who was on call'}`
        : `Not assigned automatically: ${event.comment || 'nobody was on call'}`;
    case 'escalated': {
      // Written by the escalation timer, so there's no actor; comment says why nobody new got it
      const head = `Escalated to level ${event.level ?? '?'} (not acknowledged in time)`;
      const skipped = event.skipped ? ' Passed straight through while catching up, so they were not notified.' : '';
      if (event.comment) return `${head}. ${event.comment}.${skipped}`;
      const from = nameOf(event.from);
      return (from ? `${head}: reassigned from ${from} to ${nameOf(event.to)}.` : `${head}: assigned to ${nameOf(event.to)}.`) + skipped;
    }
    case 'deleted':
      return `${actor} deleted this incident. It no longer shows in any list, but it stays in the history.`;
    // Sprint 5: closure confirmation
    case 'confirmed':
      return `${actor} confirmed the fix, so the incident is closed`;
    case 'reopened':
      return `${actor} said it isn't fixed and reopened it. It went back to the technician at a higher severity.`;
    case 'rated':
      return `${actor} rated the fix ${event.rating} out of 5`;
    case 'auto_closed':
      return 'Closed automatically: nobody confirmed or reopened it within 72 hours of being resolved';
    // Sprint 5: filed by a preventive maintenance schedule
    case 'scheduled':
      return `Filed automatically by the preventive maintenance schedule. ${event.comment || ''}`.trim();
    case 'final_escalation': {
      const from = nameOf(event.from);
      return `FINAL ESCALATION: nobody acknowledged it through every level of the policy${from ? `, so it was taken from ${from}` : ''}. It is now unassigned and pinned to the top of the team queue; the team lead and admins were notified.`;
    }
    default:
      return `${actor} updated this incident`;
  }
}

function ConfirmStatusDialog({ status, busy, onCancel, onConfirm }) {
  const copy = CONFIRM[status];
  const [reason, setReason] = useState('');
  const [acknowledged, setAcknowledged] = useState(false);

  useEffect(() => {
    function onKeyDown(e) {
      if (e.key === 'Escape' && !busy) onCancel();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [busy, onCancel]);

  const reasonOk = !copy.needsReason || reason.trim().length >= REASON_MIN;
  const ready = acknowledged && reasonOk && !busy;

  return (
    <div className="modal-overlay" onClick={() => !busy && onCancel()}>
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-status-title"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 id="confirm-status-title">{copy.title}</h3>
        <p>{copy.body}</p>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (ready) onConfirm(reason.trim());
          }}
        >
          {copy.needsReason && (
            <div className="form-group">
              <label htmlFor="reopen-reason">Reason for reopening</label>
              <textarea
                id="reopen-reason"
                rows={3}
                maxLength={COMMENT_MAX}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g. Resident reports the leak came back overnight"
                autoFocus
              />
              <p className="field-hint">At least {REASON_MIN} characters.</p>
            </div>
          )}

          <label className="checkbox">
            <input
              type="checkbox"
              checked={acknowledged}
              onChange={(e) => setAcknowledged(e.target.checked)}
              autoFocus={!copy.needsReason}
            />
            <span>I understand this changes the ticket's status for everyone.</span>
          </label>

          <div className="modal-actions">
            <button type="button" className="btn btn-outline" onClick={onCancel} disabled={busy}>
              Cancel
            </button>
            <button type="submit" className={`btn ${status === 'Open' ? 'btn-danger' : ''}`} disabled={!ready}>
              {busy ? 'Saving…' : copy.confirm}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// Sprint 5: the reporter confirms the fix (with an optional 1-5 rating) or says it's still a
// problem, which sends it back to the technician at a higher severity. Once it's closed they can
// still rate it, or change their rating.
function ClosurePanel({ ticket, closure, busy, onConfirm, onReopen, onRate }) {
  const [rating, setRating] = useState(0);
  const [reopening, setReopening] = useState(false);
  const [reason, setReason] = useState('');
  const min = closure.reopenMin || REASON_MIN;
  const resolver = nameOf(ticket.assignedTo);
  const autoClose = closure.autoCloseAt ? formatDate(closure.autoCloseAt) : null;

  if (closure.canConfirm) {
    return (
      <section className="pf-closure" aria-labelledby="closure-heading">
        <h2 id="closure-heading" className="pf-closure-title">Is it fixed?</h2>
        <p className="pf-closure-text">
          {resolver ? <><b>{resolver}</b> marked this resolved.</> : 'This was marked resolved.'} Please check that the problem is
          really gone. {autoClose && <>If you don't answer, it closes automatically on <b>{autoClose}</b>.</>}
        </p>
        <div className="pf-closure-rate">
          <span className="pf-closure-label">Rate the fix</span>
          <StarRating value={rating} onChange={setRating} label="Rate the fix (optional)" size="lg" />
        </div>
        <div className="pf-closure-actions">
          <button type="button" className="btn" disabled={busy} onClick={() => onConfirm(rating || undefined)}>
            {busy ? 'Saving…' : rating ? `Yes, it's fixed · ${rating}★` : "Yes, it's fixed"}
          </button>
          <button type="button" className="btn btn-outline" disabled={busy} onClick={() => setReopening(true)}>
            Still a problem…
          </button>
        </div>

        {reopening && (
          <Modal title="Send it back?" onClose={() => setReopening(false)} busy={busy}>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (reason.trim().length >= min) onReopen(reason.trim());
              }}
            >
              <p>
                It goes back to {resolver ? <b>{resolver}</b> : 'the technician who fixed it'} at a higher severity, and
                the escalation policy starts again if nobody picks it up.
              </p>
              <div className="form-group">
                <label htmlFor="reopen-why">What's still wrong?</label>
                <textarea
                  id="reopen-why"
                  rows={3}
                  maxLength={COMMENT_MAX}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="e.g. The sink started leaking again this morning"
                  autoFocus
                />
                <p className="field-hint">At least {min} characters. The technician sees this.</p>
              </div>
              <div className="modal-actions">
                <button type="button" className="btn btn-outline" onClick={() => setReopening(false)} disabled={busy}>Cancel</button>
                <button type="submit" className="btn btn-danger" disabled={busy || reason.trim().length < min}>
                  {busy ? 'Sending…' : 'Reopen incident'}
                </button>
              </div>
            </form>
          </Modal>
        )}
      </section>
    );
  }

  if (closure.canRate) {
    return (
      <section className="pf-closure pf-closure-done" aria-labelledby="closure-heading">
        <h2 id="closure-heading" className="pf-closure-title">{ticket.rating ? 'Your rating' : 'How was the fix?'}</h2>
        <div className="pf-closure-rate">
          <StarRating value={ticket.rating || 0} onChange={(n) => !busy && onRate(n)} label="Rate the fix" size="lg" />
        </div>
        <p className="field-hint">{ticket.rating ? 'You can change it any time.' : 'Optional. Managers use ratings to see the quality of the work.'}</p>
      </section>
    );
  }
  return null;
}

export default function IncidentTimelinePage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { logout, canSeeQueue, isAuditor } = useSession();
  const [data, setData] = useState(null); // { ticket, role, nextStatuses } from GET /tickets/:id
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  // { ok, text } after a status change or comment; a new ticket arrives with one in router state
  const [flash, setFlash] = useState(location.state?.flash ? { ok: true, text: location.state.flash } : null);
  const [busy, setBusy] = useState(false);
  const [comment, setComment] = useState('');
  const [pending, setPending] = useState(null); // status waiting on confirmation
  const [reassigning, setReassigning] = useState(false); // reassign confirmation open

  const back = canSeeQueue ? { to: '/incidents', label: 'Back to team queue' }
    : isAuditor ? { to: '/incidents', label: 'Back to all incidents' }
    : { to: '/profile', label: 'Back to my incidents' };

  // An expired login comes back as 401: clear it and go to the login page
  const handleAuthError = useCallback((err) => {
    if (err.status !== 401) return false;
    logout();
    navigate('/login', { replace: true });
    return true;
  }, [logout, navigate]);

  const load = useCallback(() => getTicket(id)
    .then((res) => {
      setData(res);
      setError('');
    })
    .catch((err) => {
      if (handleAuthError(err)) return;
      setError(err.status === 403 ? "You don't have access to this incident." : err.message);
    }), [id, handleAuthError]);

  useEffect(() => {
    setLoading(true);
    load().finally(() => setLoading(false));
  }, [load]);

  async function moveTo(status, reason = '') {
    setBusy(true);
    setFlash(null);
    try {
      // Time how long resolving takes (Performance page)
      const res = status === 'Resolved' ? await timed('resolve', () => changeStatus(id, status)) : await changeStatus(id, status);
      let text = res?.message ? `${res.message}.` : `Status changed to ${formatStatus(status)}.`;
      if (reason) {
        try {
          await addComment(id, `Reason for reopening: ${reason}`);
        } catch {
          text += ' The reason could not be saved, so please add it as a note.';
        }
      }
      setFlash({ ok: true, text });
    } catch (err) {
      if (handleAuthError(err)) return;
      setFlash({ ok: false, text: `Status not changed. ${err.message}` });
    }
    setPending(null);
    await load(); // show the ticket's current status either way
    setBusy(false);
  }

  async function reassign() {
    setBusy(true);
    setFlash(null);
    try {
      const res = await reassignTicket(id, data.assignment.onCall._id);
      setFlash({ ok: true, text: `${res.message}. The change is on the timeline.` });
    } catch (err) {
      if (handleAuthError(err)) return;
      setFlash({ ok: false, text: `Not reassigned. ${err.message}` });
    }
    setReassigning(false);
    await load();
    setBusy(false);
  }

  // Sprint 5: the reporter's answer to a Resolved incident
  async function closureAction(run, success) {
    setBusy(true);
    setFlash(null);
    try {
      const res = await run();
      setFlash({ ok: true, text: `${res?.message || success}.` });
    } catch (err) {
      if (handleAuthError(err)) return;
      setFlash({ ok: false, text: `Not saved. ${err.message}` });
    }
    await load();
    setBusy(false);
  }

  function requestMove(status) {
    if (CONFIRM[status]) setPending(status);
    else moveTo(status);
  }

  async function postComment(e) {
    e.preventDefault();
    setBusy(true);
    setFlash(null);
    try {
      const res = await addComment(id, comment);
      setComment('');
      setFlash({ ok: true, text: res.type === 'note' ? 'Note added to the timeline.' : 'Comment added to the timeline.' });
    } catch (err) {
      if (handleAuthError(err)) return;
      setFlash({ ok: false, text: `Not posted. ${err.message}` });
    }
    await load();
    setBusy(false);
  }

  if (loading) return <main className="pf-page"><p className="muted">Loading timeline…</p></main>;
  if (error) {
    return (
      <main className="pf-page">
        <Link to={back.to} className="pf-back">← {back.label}</Link>
        <p className="pf-error">{error}</p>
      </main>
    );
  }

  const { ticket, role, nextStatuses = [] } = data;
  const isSolver = role === 'solver';
  const sev = severityOf(ticket.severity);
  // Oldest first so the timeline reads top to bottom
  const events = [...(ticket.events || [])].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
  const forward = nextStatuses.filter((s) => s !== 'Open');
  const closure = data.closure || {};
  const asset = ticket.assetId && typeof ticket.assetId === 'object' ? ticket.assetId : null;
  const schedule = ticket.scheduleId && typeof ticket.scheduleId === 'object' ? ticket.scheduleId : null;
  const canReopen = nextStatuses.includes('Open');

  return (
    <main className="pf-page">
      <Link to={back.to} className="pf-back">← {back.label}</Link>

      <header className="pf-timeline-header">
        <p className="eyebrow">Ticket {String(ticket._id).slice(-6).toUpperCase()}</p>
        <div className="pf-title-row">
          <h1 className="pf-name">{ticket.title || 'Untitled incident'}</h1>
          <span className={`status status-${String(ticket.status).toLowerCase()}`}>
            {formatStatus(ticket.status)}
          </span>
        </div>
        <dl className="pf-facts">
          {sev && (
            <div><dt>Severity</dt><dd><span className={`severity severity-${sev.value}`}>{sev.label}</span></dd></div>
          )}
          <div><dt>Service</dt><dd>{ticket.service}</dd></div>
          <div><dt>Location</dt><dd>{ticket.unit}</dd></div>
          <div><dt>Reported by</dt><dd>{nameOf(ticket.userPosted)}</dd></div>
          <div><dt>Assigned to</dt><dd>{ticket.assignedTo ? nameOf(ticket.assignedTo) : 'Not yet assigned'}</dd></div>
          {asset && (
            <div><dt>Equipment</dt><dd><Link to={`/assets/${asset._id}`}>{asset.name}</Link>{asset.active === false && ' (retired)'}</dd></div>
          )}
          {ticket.rating ? <div><dt>Rating</dt><dd><StarRating value={ticket.rating} readOnly /></dd></div> : null}
          {ticket.reopenCount > 0 && <div><dt>Reopened</dt><dd>{ticket.reopenCount} time{ticket.reopenCount === 1 ? '' : 's'} by the reporter</dd></div>}
        </dl>
        {(schedule || ticket.scheduleDue) && (
          <p className="tag-row">
            <span className="tag tag-preventive">Preventive maintenance</span>
            {ticket.safetyCritical && <span className="tag tag-safety">Safety-critical</span>}
            {ticket.scheduleDue && <span className="tag">Due {ticket.scheduleDue}</span>}
            {schedule && <span className="tag tag-muted">{schedule.title} · every {schedule.every} {schedule.every === 1 ? schedule.unit.replace(/s$/, '') : schedule.unit}</span>}
          </p>
        )}
        {ticket.description && <p className="pf-description">{ticket.description}</p>}
        {ticket.photo && (
          <figure className="pf-photo">
            <a href={ticket.photo} target="_blank" rel="noreferrer">
              <img src={ticket.photo} alt={`Photo attached to “${ticket.title}”`} />
            </a>
            <figcaption>Photo from the reporter</figcaption>
          </figure>
        )}
      </header>

      {flash && (
        <p className={`flash ${flash.ok ? 'flash-ok' : 'flash-error'}`} role={flash.ok ? 'status' : 'alert'}>
          {flash.text}
        </p>
      )}

      {/* Sprint 5: the reporter confirms, reopens or rates */}
      {(closure.canConfirm || closure.canRate) && (
        <ClosurePanel
          ticket={ticket}
          closure={closure}
          busy={busy}
          onConfirm={(rating) => closureAction(() => confirmFix(id, rating), 'Thanks! The incident is closed')}
          onReopen={(reason) => closureAction(() => reopenIncident(id, reason), 'Reopened and sent back to the technician')}
          onRate={(rating) => closureAction(() => rateIncident(id, rating), `Rated ${rating} out of 5`)}
        />
      )}
      {closure.waitingForReporter && !closure.canConfirm && (
        <p className="pf-info" role="note">
          Waiting for {nameOf(ticket.userPosted) || 'the reporter'} to confirm the fix.
          {closure.autoCloseAt && <> If they don't answer, it closes automatically on <b>{formatDate(closure.autoCloseAt)}</b>.</>}
          {' '}If they say it isn't fixed, it comes back to {nameOf(ticket.assignedTo) || 'the technician'} at a higher severity.
        </p>
      )}

      {/* Ticket reached the final escalation step */}
      {ticket.escalationExhaustedAt && ticket.status === 'Open' && data.role === 'solver' && (
        <div className="final-banner" role="alert">
          <b>Final escalation.</b> Nobody acknowledged this incident through every level of the escalation
          policy, so it is unassigned and pinned to the top of the team queue. Anyone on the team can take it:
          press <b>Acknowledge</b> below.
        </div>
      )}

      {/* Team lead of this ticket's team: hand it to whoever is on call right now */}
      {data.assignment && (
        <section className="pf-assign" aria-labelledby="assign-heading">
          <div>
            <h2 id="assign-heading" className="pf-assign-title">Assignment</h2>
            <p className="pf-assign-line">
              {ticket.assignedTo ? <>Assigned to <b>{nameOf(ticket.assignedTo)}</b></> : <>Not assigned yet</>}
              {data.assignment.primary && (
                <> · On call for {data.assignment.team} now: <b>{data.assignment.primary.name}</b> ({data.assignment.primary.load}/{data.assignment.max} open)
                  {data.assignment.secondary && <>, secondary <b>{data.assignment.secondary.name}</b> ({data.assignment.secondary.load}/{data.assignment.max} open)</>}
                  {data.assignment.until && <> until {formatTime(data.assignment.until, true)}</>}
                </>
              )}
            </p>
            {!data.assignment.canReassign && data.assignment.reason && (
              <p className="pf-assign-note">{data.assignment.reason}</p>
            )}
          </div>
          <button
            type="button"
            className="btn btn-small"
            disabled={busy || !data.assignment.canReassign}
            onClick={() => setReassigning(true)}
          >
            {data.assignment.onCall && data.assignment.canReassign
              ? `${ticket.assignedTo ? 'Reassign' : 'Assign'} to ${data.assignment.onCall.name}`
              : 'Reassign'}
          </button>
        </section>
      )}

      {/* Only the ticket's team gets buttons, and only for the legal next statuses */}
      {isSolver && nextStatuses.length > 0 && (
        <div className="pf-status-actions">
          {forward.map((s) => (
            <button key={s} type="button" className="btn btn-small" disabled={busy} onClick={() => requestMove(s)}>
              {ACTION_LABELS[s] || `Move to ${s}`}
            </button>
          ))}
          {canReopen && (
            <button type="button" className="btn btn-outline btn-small" disabled={busy} onClick={() => requestMove('Open')}>
              {ACTION_LABELS.Open}…
            </button>
          )}
        </div>
      )}

      {/* Staff who filed a ticket for another department see why there are no status buttons */}
      {!isSolver && canSeeQueue && (
        <p className="pf-info">
          You filed this ticket, so you can comment on it. Its status is updated by the team that handles {ticket.service}.
        </p>
      )}

      <h2 className="pf-section-title">Timeline</h2>
      {events.length === 0 ? (
        <p className="pf-empty">No activity recorded for this incident yet.</p>
      ) : (
        <ol className="pf-timeline">
          {events.map((e) => (
            <li key={e._id || `${e.type}-${e.createdAt}`} className={`pf-event pf-event-${e.type}`}>
              <p className="pf-event-text">{describe(e)}</p>
              {e.type === 'rated' && <StarRating value={e.rating} readOnly />}
              {(e.type === 'comment' || e.type === 'note' || e.type === 'reopened') && e.comment && (
                <blockquote className="pf-event-comment">{e.comment}</blockquote>
              )}
              <time className="pf-event-time" dateTime={e.createdAt}>
                {formatDate(e.createdAt)}
              </time>
            </li>
          ))}
        </ol>
      )}

      {data.readOnly ? (
        <p className="muted" role="note">
          {ticket.active === false
            ? 'This incident was deleted, so it is read-only.'
            : 'You have read-only access to this incident.'}
        </p>
      ) : (
      <form className="pf-comment-form" onSubmit={postComment}>
        <label htmlFor="ticket-comment" className="pf-comment-label">
          {isSolver ? 'Add a note for the reporter' : 'Add a comment for the team'}
        </label>
        <textarea
          id="ticket-comment"
          className="pf-bio-input"
          rows={3}
          maxLength={COMMENT_MAX}
          value={comment}
          onChange={(e) => setComment(e.target.value)}
        />
        <div className="pf-bio-actions">
          <span className="pf-char-count">Visible to the reporter and the team. It can't be edited after posting.</span>
          <button type="submit" className="btn btn-small" disabled={busy || !comment.trim()}>
            {isSolver ? 'Add note' : 'Add comment'}
          </button>
        </div>
      </form>
      )}

      {pending && (
        <ConfirmStatusDialog
          status={pending}
          busy={busy}
          onCancel={() => setPending(null)}
          onConfirm={(reason) => moveTo(pending, reason)}
        />
      )}

      {reassigning && data.assignment?.onCall && (
        <Modal title={ticket.assignedTo ? 'Reassign this ticket?' : 'Assign this ticket?'} onClose={() => setReassigning(false)} busy={busy}>
          <p>
            {ticket.assignedTo
              ? <>This moves the ticket from <b>{nameOf(ticket.assignedTo)}</b> to <b>{data.assignment.onCall.name}</b>, the {data.assignment.onCall.role} on call for {data.assignment.team} right now.</>
              : <>This gives the ticket to <b>{data.assignment.onCall.name}</b>, the {data.assignment.onCall.role} on call for {data.assignment.team} right now.</>}
            {' '}The status stays {formatStatus(ticket.status)}, and the timeline records the time, who made the change, and the previous and new responder.
          </p>
          <div className="modal-actions">
            <button type="button" className="btn btn-outline" onClick={() => setReassigning(false)} disabled={busy} autoFocus>Cancel</button>
            <button type="button" className="btn" onClick={reassign} disabled={busy}>
              {busy ? 'Saving…' : `${ticket.assignedTo ? 'Reassign' : 'Assign'} to ${data.assignment.onCall.name}`}
            </button>
          </div>
        </Modal>
      )}
    </main>
  );
}
