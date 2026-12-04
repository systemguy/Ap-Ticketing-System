// Sprint 5 analytics for the admin dashboard (GET /admin/analytics).
//
// Rules:
//   - History stays history. Deleted people, services and incidents all still count. Each list says
//     which entries were deleted so the page can mark them.
//   - "This month" means the Central-time calendar month (from the 1st at midnight), not the
//     last 30 days.
//   - Mean time to acknowledge = from filing to the first time the ticket went to Acknowledged.
//     Mean time to resolve = from filing to the first time it went to Resolved. Both come from the
//     timeline. Older tickets without a timeline entry use acknowledgedAt / resolvedAt instead.
//     The "this month" averages use incidents filed this month.
//   - Top responders count the incidents each person marked Resolved this month. If a ticket was
//     resolved more than once this month, only the last person to resolve it counts.
//   - An escalation is one step up the team's policy: an `escalated` timeline entry for level 1, 2,
//     and so on, or `final_escalation` for the final step. Steps the timer skipped while catching
//     up still count, because the ticket still moved up that level.
const Ticket = require('../models/tickets')
const User = require('../models/user')
const Service = require('../models/services')
const { centralMoment, centralDate } = require('./time')

const ESCALATION_TYPES = ['escalated', 'final_escalation']
const minutesBetween = (a, b) => (new Date(b) - new Date(a)) / 60000
const mean = (xs) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null)

// Start of this Central calendar month and of the next one
function monthBounds(now = new Date()) {
	const today = centralDate(now) // YYYY-MM-DD
	const [y, m] = today.split('-').map(Number)
	const key = (yy, mm) => `${yy}-${String(mm).padStart(2, '0')}-01`
	const start = centralMoment(key(y, m), 0)
	const end = m === 12 ? centralMoment(key(y + 1, 1), 0) : centralMoment(key(y, m + 1), 0)
	const daysSoFar = Number(today.slice(8, 10))
	return { start, end, label: today.slice(0, 7), daysSoFar }
}

// When a ticket first reached a status, from its timeline (or the date field for older tickets)
// Overrides never count: a forced status isn't real work. The date field is only a fallback for
// old tickets that have no timeline at all (an override also sets those fields).
function firstReached(ticket, status, field) {
	const events = ticket.events || []
	const e = events.find((x) => x.type === 'status_change' && x.to === status)
	if (e) return e.createdAt
	return events.length ? null : ticket[field] ?? null
}

// One summary of time-to-acknowledge and time-to-resolve for a group of tickets
function timing(tickets) {
	const ack = []
	const res = []
	for (const t of tickets) {
		const a = firstReached(t, 'Acknowledged', 'acknowledgedAt')
		const r = firstReached(t, 'Resolved', 'resolvedAt')
		if (a && new Date(a) >= new Date(t.createdAt)) ack.push(minutesBetween(t.createdAt, a))
		if (r && new Date(r) >= new Date(t.createdAt)) res.push(minutesBetween(t.createdAt, r))
	}
	return {
		acknowledge: { meanMinutes: mean(ack), count: ack.length },
		resolve: { meanMinutes: mean(res), count: res.length },
	}
}

async function buildAnalytics(now = new Date()) {
	const month = monthBounds(now)
	const inMonth = (at) => at && new Date(at) >= month.start && new Date(at) < month.end

	const [tickets, userCounts, services] = await Promise.all([
		// Every incident ever filed, deleted ones too. Only the fields we need.
		Ticket.find({}).select('service severity status createdAt acknowledgedAt resolvedAt assignedTo active events.type events.to events.level events.actor events.skipped events.fields events.createdAt').lean(),
		Promise.all([
			User.countDocuments({}),
			User.countDocuments({ active: false }),
			User.countDocuments({ createdAt: { $gte: month.start, $lt: month.end } }),
		]),
		Service.find({}).select('name teamId active').lean(),
	])
	const [usersTotal, usersDeleted, usersThisMonth] = userCounts
	const serviceByName = new Map(services.map((s) => [s.name, s]))
	const thisMonth = tickets.filter((t) => inMonth(t.createdAt))

	// ---- Incidents ----
	const open = tickets.filter((t) => t.active !== false && ['Open', 'Acknowledged', 'Investigating'].includes(t.status)).length
	const perDay = Array.from({ length: month.daysSoFar }, (_, i) => ({ day: i + 1, count: 0 }))
	for (const t of thisMonth) {
		const d = Number(centralDate(new Date(t.createdAt)).slice(8, 10))
		if (perDay[d - 1]) perDay[d - 1].count++
	}

	// ---- Top services this month ----
	const byService = new Map()
	for (const t of thisMonth) byService.set(t.service, (byService.get(t.service) ?? 0) + 1)
	const topServices = [...byService.entries()]
		.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
		.slice(0, 3)
		.map(([name, count]) => {
			const s = serviceByName.get(name)
			return { name, count, team: s?.teamId ?? null, deleted: s ? s.active === false : false }
		})

	// ---- Top responders this month (incidents resolved) ----
	const resolver = new Map() // ticket id -> user id of the last resolution this month
	for (const t of tickets) {
		const resolutions = (t.events || []).filter((e) => e.type === 'status_change' && e.to === 'Resolved' && inMonth(e.createdAt) && e.actor)
		if (resolutions.length) resolver.set(String(t._id), String(resolutions[resolutions.length - 1].actor))
		else if (!(t.events || []).length && inMonth(t.resolvedAt) && t.assignedTo) resolver.set(String(t._id), String(t.assignedTo))
	}
	const byResponder = new Map()
	for (const id of resolver.values()) byResponder.set(id, (byResponder.get(id) ?? 0) + 1)
	const people = await User.find({ _id: { $in: [...byResponder.keys()] } }).select('name team active').lean()
	const personById = new Map(people.map((p) => [String(p._id), p]))
	const topResponders = [...byResponder.entries()]
		.map(([id, count]) => ({ id, count, person: personById.get(id) }))
		.sort((a, b) => b.count - a.count || (a.person?.name ?? '').localeCompare(b.person?.name ?? ''))
		.slice(0, 3)
		.map(({ id, count, person }) => ({
			_id: id,
			name: person?.name ?? 'Unknown account',
			team: person?.team && person.team !== 'user' ? person.team : null,
			deleted: person ? person.active === false : false,
			resolved: count,
		}))

	// ---- Severity this month ----
	const severity = [1, 2, 3, 4].map((level) => ({ level, count: thisMonth.filter((t) => Number(t.severity) === level).length }))

	// ---- Overrides (admins and team leads skipping the normal rules) ----
	// Counted on their own and left out of the mean times above, so forced closes don't look like work.
	const overrideCounts = () => ({ total: 0, statusChanges: 0, reassignments: 0, forcedCloses: 0, incidents: new Set() })
	const overrides = { allTime: overrideCounts(), thisMonth: overrideCounts() }
	for (const t of tickets) {
		for (const e of t.events || []) {
			if (e.type !== 'override') continue
			for (const bucket of inMonth(e.createdAt) ? [overrides.allTime, overrides.thisMonth] : [overrides.allTime]) {
				bucket.total++
				if (e.fields?.includes('status')) bucket.statusChanges++
				if (e.fields?.includes('assignee')) bucket.reassignments++
				if (e.to === 'Closed') bucket.forcedCloses++
				bucket.incidents.add(String(t._id))
			}
		}
	}
	const overrideSummary = (b) => ({ ...b, incidents: b.incidents.size })

	// ---- Escalations ----
	const tiers = new Map() // "1", "2", ..., "final" -> { allTime, thisMonth }
	const escalatedTickets = { allTime: new Set(), thisMonth: new Set() }
	let allTime = 0
	let monthCount = 0
	let skipped = 0
	for (const t of tickets) {
		for (const e of t.events || []) {
			if (!ESCALATION_TYPES.includes(e.type)) continue
			const key = e.type === 'final_escalation' ? 'final' : String(e.level ?? '?')
			const row = tiers.get(key) ?? { allTime: 0, thisMonth: 0 }
			row.allTime++
			allTime++
			escalatedTickets.allTime.add(String(t._id))
			if (e.skipped) skipped++
			if (inMonth(e.createdAt)) {
				row.thisMonth++
				monthCount++
				escalatedTickets.thisMonth.add(String(t._id))
			}
			tiers.set(key, row)
		}
	}
	const tierList = [...tiers.entries()]
		.sort(([a], [b]) => (a === 'final') - (b === 'final') || Number(a) - Number(b))
		.map(([tier, counts]) => ({ tier, ...counts }))

	return {
		generatedAt: now,
		month: { label: month.label, start: month.start, end: month.end },
		users: { total: usersTotal, deleted: usersDeleted, active: usersTotal - usersDeleted, newThisMonth: usersThisMonth },
		incidents: {
			allTime: tickets.length,
			deletedAllTime: tickets.filter((t) => t.active === false).length,
			thisMonth: thisMonth.length,
			openNow: open,
			resolvedThisMonth: resolver.size,
			perDayThisMonth: perDay,
		},
		timing: { allTime: timing(tickets), thisMonth: timing(thisMonth) },
		topServices,
		topResponders,
		severityThisMonth: severity,
		overrides: { allTime: overrideSummary(overrides.allTime), thisMonth: overrideSummary(overrides.thisMonth) },
		escalations: {
			allTime,
			thisMonth: monthCount,
			skippedCatchUp: skipped,
			incidentsEscalated: { allTime: escalatedTickets.allTime.size, thisMonth: escalatedTickets.thisMonth.size },
			tiers: tierList,
		},
	}
}

module.exports = { buildAnalytics, monthBounds }
