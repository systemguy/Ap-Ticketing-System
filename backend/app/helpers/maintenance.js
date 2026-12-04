// Sprint 5: Preventive Maintenance Scheduler.
//
// A schedule repeats every N days, months or years from its start date. When a repetition comes
// due (at DUE_HOUR, Central time, on its date), the scheduler files an incident for the schedule's
// service and assigns it through the on-call rotation, under the team's lock and with the same
// 3-incident limit as any other incident (helpers/shifts.js).
//
//   - No duplicates: a ticket stores its scheduleId and scheduleDue, and that pair is a unique index,
//     so running the job twice (or on two servers) files each due date once.
//   - Missed runs (the server was down for a week): only the latest missed date is filed, with a
//     note on the timeline, so nobody gets a pile of identical tickets.
//   - Safety-critical tasks escalate like any other incident. Their escalation clock starts at the
//     due time, so a task that is already overdue escalates right away. Other preventive tasks are
//     assigned but never escalate (helpers/escalation.js skips safetyCritical: false).
const Ticket = require('../models/tickets')
const Service = require('../models/services')
const Team = require('../models/team')
const MaintenanceSchedule = require('../models/maintenanceSchedule')
const { centralDate, centralMoment, addDays, isDateKey } = require('./time')
const { onCallAssignee, withTeamLock } = require('./shifts')
const { notifyAssigned } = require('./notify')

const DUE_HOUR = 7 // 7 AM, when the day shift starts

const daysInMonth = (year, month) => new Date(Date.UTC(year, month, 0)).getUTCDate() // month is 1-12

// The date of repetition n (0 is the start date). Months and years keep the start's day of the
// month, clamped to the month's last day: Jan 31 monthly -> Feb 28 (29 in a leap year), Mar 31.
// Feb 29 yearly -> Feb 28 in other years, Feb 29 again in the next leap year.
function occurrenceDate(startDate, every, unit, n) {
	if (!isDateKey(startDate)) throw new Error(`Bad start date: ${startDate}`)
	if (unit === 'days') return addDays(startDate, every * n)
	const months = (unit === 'years' ? 12 : 1) * every * n
	if (unit !== 'months' && unit !== 'years') throw new Error(`Bad unit: ${unit}`)
	const [y, m, d] = startDate.split('-').map(Number)
	const index = (m - 1) + months
	const year = y + Math.floor(index / 12)
	const month = (index % 12) + 1
	const day = Math.min(d, daysInMonth(year, month))
	return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

// The next `count` due dates from repetition n onwards
const upcomingDates = (s, count = 5, from = s.occurrence ?? 0) =>
	Array.from({ length: count }, (_, i) => occurrenceDate(s.startDate, s.every, s.unit, from + i))

// What a schedule should file now. Returns null when nothing is due, otherwise
// { due, missed, nextOccurrence, nextDue }: file one ticket for `due` (the latest date that has
// come due), skip `missed` earlier dates, and move the schedule on to nextDue.
function dueNow(schedule, now = new Date()) {
	if (!schedule || schedule.paused || schedule.active === false) return null
	let n = schedule.occurrence ?? 0
	let date = occurrenceDate(schedule.startDate, schedule.every, schedule.unit, n)
	if (now < centralMoment(date, DUE_HOUR)) return null
	let due = date
	let missed = 0
	for (;;) {
		const next = occurrenceDate(schedule.startDate, schedule.every, schedule.unit, n + 1)
		if (now < centralMoment(next, DUE_HOUR)) return { due, missed, nextOccurrence: n + 1, nextDue: next }
		missed++
		n++
		due = next
		if (missed > 5000) throw new Error('Schedule is too far behind') // safety net, never expected
	}
}

// Files the ticket for one due date and moves the schedule on. Returns the ticket, or null if
// another run already filed it (the unique index refused the duplicate).
async function fileDue(schedule, plan, now = new Date()) {
	const dueAt = centralMoment(plan.due, DUE_HOUR)
	// Move the schedule on first, matched on where it was, so two runs can't both claim this date
	const claimed = await MaintenanceSchedule.findOneAndUpdate(
		{ _id: schedule._id, occurrence: schedule.occurrence ?? 0 },
		{ $set: { occurrence: plan.nextOccurrence, nextDue: plan.nextDue, lastRunAt: now } },
		{ returnDocument: 'after' })
	if (!claimed) return null

	const service = await Service.findOne({ name: schedule.service })
	const team = service?.teamId ? await Team.findOne({ name: service.teamId, active: { $ne: false } }) : null
	const note = [
		`Preventive maintenance due ${plan.due}`,
		plan.missed ? `(${plan.missed} earlier date${plan.missed === 1 ? ' was' : 's were'} missed while the scheduler wasn't running and ${plan.missed === 1 ? 'was' : 'were'} skipped)` : '',
		schedule.safetyCritical ? '· safety-critical, escalates if not acknowledged' : '',
	].filter(Boolean).join(' ')
	let assignee = null
	let reason = null
	const save = async () => {
		const events = [
			{ type: 'scheduled', comment: note, createdAt: now },
			assignee
				? { type: 'auto_assigned', to: assignee.name, comment: reason, createdAt: now }
				: { type: 'auto_assigned', comment: reason, createdAt: now },
		]
		try {
			return await Ticket.create({
				userPosted: schedule.createdBy,
				title: `Preventive: ${schedule.title}`,
				description: schedule.description,
				service: schedule.service,
				type: schedule.service,
				unit: schedule.location,
				severity: schedule.severity,
				status: 'Open',
				createdAt: now,
				resolved: false,
				assignedTo: assignee?._id,
				assetId: schedule.assetId || undefined,
				scheduleId: schedule._id,
				scheduleDue: plan.due,
				safetyCritical: Boolean(schedule.safetyCritical),
				// Escalation counts from when it was due, so an overdue safety task escalates now
				escalationClockAt: dueAt < now ? dueAt : now,
				events,
			})
		} catch (err) {
			if (err.code === 11000) return null // already filed for this date
			throw err
		}
	}
	let ticket
	if (!team) {
		reason = `No team owns ${schedule.service} yet`
		ticket = await save()
	} else {
		ticket = await withTeamLock(team._id, async () => {
			const result = await onCallAssignee(team._id, now)
			if (result.responder) {
				assignee = result.responder
				reason = result.role === 'secondary' ? 'secondary on call (the primary already has 3 open incidents)' : undefined
			} else {
				reason = result.reason === 'at-capacity'
					? `Everyone on call for ${team.name} already has 3 open incidents`
					: `Nobody is on call for ${team.name} right now`
			}
			return save()
		})
	}
	if (!ticket) return null
	await MaintenanceSchedule.updateOne({ _id: schedule._id }, { $set: { lastTicket: ticket._id } })
	if (assignee) await notifyAssigned(ticket, assignee._id, { how: 'on-call' })
	return ticket
}

// Checks every schedule and files what is due. Returns how many tickets were filed.
async function runMaintenance(now = new Date()) {
	const today = centralDate(now)
	const schedules = await MaintenanceSchedule.find({ active: { $ne: false }, paused: { $ne: true }, nextDue: { $lte: today } })
	let filed = 0
	for (const schedule of schedules) {
		try {
			const plan = dueNow(schedule, now)
			if (plan && await fileDue(schedule, plan, now)) filed++
		} catch (err) {
			console.error(`[maintenance] schedule ${schedule._id} failed: ${err.message}`)
		}
	}
	return filed
}

module.exports = { DUE_HOUR, occurrenceDate, upcomingDates, dueNow, fileDue, runMaintenance, daysInMonth }
