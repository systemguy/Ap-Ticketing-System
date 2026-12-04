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
//   - Fix quality (Sprint 5, closure confirmation): each time a technician marks a ticket Resolved
//     is one resolution. It counts as reopened if the reporter then says it isn't fixed. A
//     ticket's rating goes to the technician who resolved it last. Teams are the team that owns
//     the ticket's service. All time.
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
function firstReached(ticket, status, field) {
	const e = (ticket.events || []).find((x) => x.type === 'status_change' && x.to === status)
	return e?.createdAt ?? ticket[field] ?? null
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
		Ticket.find({}).select('service severity status createdAt acknowledgedAt resolvedAt assignedTo active rating reopenCount scheduleId events.type events.to events.level events.actor events.skipped events.createdAt').lean(),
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

	// ---- Fix quality: reopen rate and rating per technician and team ----
	const quality = await fixQuality(tickets, serviceByName)

	// ---- Severity this month ----
	const severity = [1, 2, 3, 4].map((level) => ({ level, count: thisMonth.filter((t) => Number(t.severity) === level).length }))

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
		quality,
		severityThisMonth: severity,
		escalations: {
			allTime,
			thisMonth: monthCount,
			skippedCatchUp: skipped,
			incidentsEscalated: { allTime: escalatedTickets.allTime.size, thisMonth: escalatedTickets.thisMonth.size },
			tiers: tierList,
		},
	}
}

// Resolutions, reporter reopens and ratings, per technician and per team (see the rules at the top)
async function fixQuality(tickets, serviceByName) {
	const blank = () => ({ resolutions: 0, reopened: 0, ratings: 0, ratingSum: 0 })
	const techs = new Map()
	const teams = new Map()
	const overall = blank()
	const add = (map, key, field, by = 1) => {
		if (!map.has(key)) map.set(key, blank())
		map.get(key)[field] += by
	}
	for (const t of tickets) {
		const team = serviceByName.get(t.service)?.teamId ?? null
		const resolutions = [] // technician ids, in order
		let last = null
		const events = t.events || []
		for (const e of events) {
			if (e.type === 'status_change' && e.to === 'Resolved' && e.actor) {
				last = { tech: String(e.actor), reopened: false }
				resolutions.push(last)
			} else if (e.type === 'reopened' && last && !last.reopened) {
				last.reopened = true
			}
		}
		// Tickets from before the timeline existed: one resolution by whoever has it
		if (!events.length && t.resolvedAt && t.assignedTo) resolutions.push({ tech: String(t.assignedTo), reopened: false })
		for (const r of resolutions) {
			for (const [map, key] of [[techs, r.tech], [teams, team]]) {
				if (key == null) continue
				add(map, key, 'resolutions')
				if (r.reopened) add(map, key, 'reopened')
			}
			overall.resolutions++
			if (r.reopened) overall.reopened++
		}
		const finalTech = resolutions.length ? resolutions[resolutions.length - 1].tech : null
		if (Number.isInteger(t.rating) && finalTech) {
			for (const [map, key] of [[techs, finalTech], [teams, team]]) {
				if (key == null) continue
				add(map, key, 'ratings')
				add(map, key, 'ratingSum', t.rating)
			}
			overall.ratings++
			overall.ratingSum += t.rating
		}
	}
	const finish = (x) => ({
		resolutions: x.resolutions,
		reopened: x.reopened,
		reopenRate: x.resolutions ? x.reopened / x.resolutions : null,
		ratings: x.ratings,
		averageRating: x.ratings ? x.ratingSum / x.ratings : null,
	})
	const people = await User.find({ _id: { $in: [...techs.keys()] } }).select('name team active').lean()
	const byId = new Map(people.map((p) => [String(p._id), p]))
	return {
		overall: finish(overall),
		technicians: [...techs.entries()].map(([id, x]) => {
			const p = byId.get(id)
			return {
				_id: id,
				name: p?.name ?? 'Unknown account',
				team: p?.team && p.team !== 'user' ? p.team : null,
				deleted: p ? p.active === false : false,
				...finish(x),
			}
		}).sort((a, b) => b.resolutions - a.resolutions || a.name.localeCompare(b.name)),
		teams: [...teams.entries()].map(([name, x]) => ({ name, ...finish(x) }))
			.sort((a, b) => b.resolutions - a.resolutions || a.name.localeCompare(b.name)),
	}
}

module.exports = { buildAnalytics, monthBounds, fixQuality }
