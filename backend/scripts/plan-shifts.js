// Schedules every team from where its schedule ends (or from now) for the next N days, using
// the team's own active staff. Two pairs take turns, so every shift has a primary and a secondary
// and nobody is on call on back-to-back shifts. Checks the whole schedule; writes only if every
// rule passes.
//
//   node --env-file=.env scripts/plan-shifts.js --days=21            preview
//   node --env-file=.env scripts/plan-shifts.js --days=21 --apply    write
//
// Test accounts (names with "test") and the professor's account are only used if a team doesn't
// have 4 other people.
const mongoose = require('../database')
const User = require('../app/models/user')
const Team = require('../app/models/team')
const Shift = require('../app/models/shift')
const { SLOTS, slotTimes, teamProblems, responderProblems, forCheck } = require('../app/helpers/shifts')
const { centralDate, addDays } = require('../app/helpers/time')
const { NOT_DELETED } = require('../app/helpers/softDelete')

const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')))
const APPLY = 'apply' in args
const DAYS = Number(args.days ?? 21)
const ORDER = Object.keys(SLOTS)

// Every slot from the first one that ends after `from`, through `days` days ahead
function slotsFrom(from, days) {
	const out = []
	const first = centralDate(from)
	for (let d = addDays(first, -1); d <= addDays(first, days); d = addDays(d, 1)) {
		for (const slot of ORDER) {
			const t = slotTimes(d, slot)
			if (t.end > from) out.push({ date: d, slot, ...t })
		}
	}
	return out
}

async function main() {
	if (!(DAYS >= 1 && DAYS <= 60)) throw new Error('--days is 1 to 60')
	await mongoose.connection.asPromise()
	const now = new Date()
	const teams = await Team.find(NOT_DELETED).sort({ name: 1 })
	const plan = []
	for (const team of teams) {
		const members = await User.find({ team: team.name, ...NOT_DELETED, role: { $nin: ['auditor'] } }).select('name').sort({ name: 1 })
		const real = members.filter((u) => !/test|michaels/i.test(u.name))
		const pool = real.length >= 4 ? real : [...real, ...members.filter((u) => !real.includes(u) && !/michaels/i.test(u.name))]
		if (pool.length < 4) {
			console.log(`${team.name}: only ${pool.length} people, needs 4 to cover every shift without back-to-backs. Skipped.`)
			continue
		}
		const last = await Shift.findOne({ team: team._id, end: { $gt: now } }).sort({ end: -1 })
		const from = last ? last.end : now
		const before = last ? [last.responder, last.secondary].filter(Boolean).map(String) : []
		// Two pairs that never share anyone; the first pair avoids whoever has the shift just before
		// People with a name nobody else on the team has go first, so pairs are easy to tell apart
		const seen = new Set()
		const distinct = pool.filter((u) => !seen.has(u.name) && seen.add(u.name))
		const byPref = [...distinct, ...pool.filter((u) => !distinct.includes(u))]
		const order = [...byPref.filter((u) => !before.includes(String(u._id))), ...byPref.filter((u) => before.includes(String(u._id)))]
		const pairs = [[order[0], order[1]], [order[2], order[3]]]
		slotsFrom(from, DAYS).forEach((s, k) => {
			const pair = pairs[k % 2]
			const flip = Math.floor(k / 2) % 2 // primary and secondary swap each time the pair comes back
			plan.push({ team: team._id, teamName: team.name, date: s.date, slot: s.slot, start: s.start, end: s.end,
				responder: pair[flip]._id, responderName: pair[flip].name, secondary: pair[1 - flip]._id, secondaryName: pair[1 - flip].name })
		})
		console.log(`${team.name.padEnd(10)} ${plan.filter((p) => p.teamName === team.name).length} shifts from ${from.toISOString().slice(0, 16)}Z, pairs: ${pairs.map((p) => p.map((u) => u.name).join(' + ')).join('  |  ')}`)
	}

	const existing = await Shift.find({ end: { $gt: now } }).populate('team', 'name').populate('responder', 'name').populate('secondary', 'name')
	const list = [...existing.map((s) => forCheck(s)), ...plan.map((p) => ({ team: p.team, teamName: p.teamName, responder: p.responder, responderName: p.responderName, secondary: p.secondary, secondaryName: p.secondaryName, start: p.start, end: p.end }))]
	const problems = [...teams.flatMap((t) => teamProblems(t.name, list.filter((x) => String(x.team) === String(t._id)), now)), ...responderProblems(list, now)]
	if (problems.length) {
		console.log(`\n${problems.length} rule problem(s), nothing written:\n  ${problems.slice(0, 10).join('\n  ')}`)
		process.exitCode = 1
		return
	}
	console.log(`\nAll rules pass (${plan.length} new shifts).`)
	if (!APPLY) return console.log('Preview only. Add --apply to write.')
	await Shift.insertMany(plan.map(({ teamName, responderName, secondaryName, ...s }) => s))
	console.log(`Wrote ${plan.length} shifts.`)
}

main().catch((e) => { console.error(e.message); process.exitCode = 1 }).finally(() => mongoose.disconnect())
