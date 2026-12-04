// Sprint 5: Closure Confirmation and Rating.
//
// Today an incident is "done" when the technician says so. With this feature the person who
// reported it gets the last word:
//   - Resolved -> Closed: the reporter confirms the fix (POST /tickets/:id/confirm), optionally
//     with a 1-5 rating. With no answer in 72 hours it closes on its own (runAutoClose).
//   - Resolved -> Open: the reporter says it isn't fixed (POST /tickets/:id/reopen). It goes back
//     to the technician who resolved it, one severity level higher (Critical stays Critical), and
//     its escalation policy starts again.
//   - Only Resolved tickets can be confirmed or reopened this way.
// Solvers can't close a Resolved ticket themselves any more; the team lead and admins still can
// (e.g. when the reporter's account was deleted).
const Ticket = require('../models/tickets')

const AUTO_CLOSE_HOURS = 72
const AUTO_CLOSE_MS = AUTO_CLOSE_HOURS * 3600e3
const REASON_MIN = 10

const isValidRating = (value) => Number.isInteger(value) && value >= 1 && value <= 5
// A rating is optional; when it's given it must be a whole number from 1 to 5
const ratingProblem = (value) => (value === undefined || value === null || isValidRating(value)
	? null : 'Rating must be a whole number from 1 to 5')

// Only a Resolved ticket waits on the reporter
const canConfirmOrReopen = (ticket) => ticket?.status === 'Resolved' && ticket.active !== false

// When an unanswered Resolved ticket closes itself
const autoCloseAt = (ticket) => (ticket?.status === 'Resolved' && ticket.resolvedAt
	? new Date(new Date(ticket.resolvedAt).getTime() + AUTO_CLOSE_MS) : null)
const isAutoCloseDue = (ticket, now = new Date()) => {
	const at = autoCloseAt(ticket)
	return Boolean(at) && ticket.active !== false && now >= at
}

// Reopened tickets come back one level more severe, up to Critical (4)
const raisedSeverity = (severity) => Math.min(4, Math.max(1, Number(severity) || 1) + 1)

// The technician who resolved it last: the actor on the latest move to Resolved, or whoever has
// it for tickets from before the timeline existed
function lastResolver(ticket) {
	const events = ticket.events || []
	for (let i = events.length - 1; i >= 0; i--) {
		const e = events[i]
		if (e.type === 'status_change' && e.to === 'Resolved' && e.actor) return e.actor._id ?? e.actor
	}
	return ticket.assignedTo?._id ?? ticket.assignedTo ?? null
}

// Closes every Resolved ticket that has waited 72 hours. Returns how many were closed.
async function runAutoClose(now = new Date()) {
	const cutoff = new Date(now.getTime() - AUTO_CLOSE_MS)
	const res = await Ticket.updateMany(
		{ status: 'Resolved', resolvedAt: { $lte: cutoff }, active: { $ne: false } },
		{
			$set: { status: 'Closed', closedAt: now, resolved: true },
			$push: { events: { type: 'auto_closed', comment: `Nobody confirmed or reopened it within ${AUTO_CLOSE_HOURS} hours`, createdAt: now } },
		})
	return res.modifiedCount ?? 0
}

module.exports = {
	AUTO_CLOSE_HOURS, AUTO_CLOSE_MS, REASON_MIN,
	isValidRating, ratingProblem, canConfirmOrReopen, autoCloseAt, isAutoCloseDue, raisedSeverity, lastResolver, runAutoClose,
}
