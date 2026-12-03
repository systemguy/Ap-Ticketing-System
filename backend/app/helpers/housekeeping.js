// Background jobs for the Sprint 5 novel features (runs every minute, HOUSEKEEPING_INTERVAL_MS):
//   - Preventive maintenance: files an incident for every task that's due, then moves it to its next date.
//   - Closure confirmation: an incident left Resolved for 72 hours without the reporter answering closes itself.
const Ticket = require('../models/tickets')
const MaintenanceSchedule = require('../models/maintenanceSchedule')
const { createIncident } = require('./incidents')
const { dueOn, nextDueAfter } = require('./dueDates')

const AUTO_CLOSE_MS = 72 * 3600e3

// File incidents for every task that's due. Each task is claimed with one atomic update on its
// nextDue, so two runs (or two servers) can never file the same one twice.
async function runMaintenance(now = new Date()) {
	const due = await MaintenanceSchedule.find({ active: { $ne: false }, nextDue: { $lte: now } })
	let filed = 0
	for (const task of due) {
		const next = nextDueAfter(task.nextDue, task.everyDays, now)
		const claimed = await MaintenanceSchedule.findOneAndUpdate(
			{ _id: task._id, nextDue: task.nextDue, active: { $ne: false } },
			{ $set: { nextDue: next, lastRunAt: now } },
			{ returnDocument: 'after' })
		if (!claimed) continue
		try {
			const { ticket } = await createIncident(task.createdBy, {
				title: `Preventive maintenance: ${task.title}`,
				description: `Scheduled every ${task.everyDays} day${task.everyDays === 1 ? '' : 's'}.${task.safetyCritical ? ' Safety-critical.' : ''}`,
				service: task.service,
				severity: task.safetyCritical ? 4 : task.severity,
				unit: task.location || 'Building',
				scheduleId: task._id,
				assetId: task.assetId,
			}, { createdEvent: { comment: `Filed automatically by the maintenance schedule (every ${task.everyDays} days)` } })
			await MaintenanceSchedule.updateOne({ _id: task._id }, { $set: { lastTicket: ticket._id } })
			filed++
		} catch (err) {
			// e.g. its service was deleted: leave the task, it will be listed with the problem
			console.error(`[maintenance] "${task.title}" not filed: ${err.message}`)
			await MaintenanceSchedule.updateOne({ _id: task._id }, { $set: { lastError: err.message } }, { strict: false })
		}
	}
	return filed
}

// Resolved incidents the reporter never answered: close them after 72 hours
async function autoCloseResolved(now = new Date()) {
	const cutoff = new Date(+now - AUTO_CLOSE_MS)
	const stale = await Ticket.find({ status: 'Resolved', active: { $ne: false }, resolvedAt: { $lte: cutoff } }).select('_id resolvedAt')
	let closed = 0
	for (const t of stale) {
		const r = await Ticket.updateOne(
			{ _id: t._id, status: 'Resolved', resolvedAt: t.resolvedAt },
			{ $set: { status: 'Closed', closedAt: now, resolved: true },
				$push: { events: { type: 'auto_closed', from: 'Resolved', to: 'Closed', comment: 'Closed automatically: no answer from the reporter for 72 hours', createdAt: now } } })
		closed += r.modifiedCount
	}
	return closed
}

function startHousekeeping() {
	const every = Number(process.env.HOUSEKEEPING_INTERVAL_MS ?? 60000)
	if (!every) return null
	let running = false
	const tick = async () => {
		if (running) return
		running = true
		try {
			const filed = await runMaintenance()
			const closed = await autoCloseResolved()
			if (filed || closed) console.log(`[housekeeping] ${filed} maintenance incident(s) filed, ${closed} closed after 72 h`)
		} catch (err) {
			console.error('[housekeeping] run failed:', err.message)
		} finally {
			running = false
		}
	}
	setTimeout(tick, 5000)
	return setInterval(tick, every)
}

module.exports = { nextDueAfter, dueOn, runMaintenance, autoCloseResolved, startHousekeeping, AUTO_CLOSE_MS }
