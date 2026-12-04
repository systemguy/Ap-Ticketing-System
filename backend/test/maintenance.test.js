// Preventive Maintenance Scheduler (proposal: unit tests + the scheduler parts of the acceptance tests)
const test = require('node:test')
const assert = require('node:assert/strict')
const { load } = require('./stub')

const { occurrenceDate, dueNow, upcomingDates, DUE_HOUR } = load('app/helpers/maintenance', fakeDeps().deps)

// Central time: 7 AM CST is 13:00 UTC, 7 AM CDT is 12:00 UTC
const at = (iso) => new Date(iso)

test('next due date every 30, 90 and 365 days', () => {
	assert.equal(occurrenceDate('2027-01-01', 30, 'days', 1), '2027-01-31')
	assert.equal(occurrenceDate('2027-01-01', 30, 'days', 2), '2027-03-02') // Feb has 28 days in 2027
	assert.equal(occurrenceDate('2027-01-15', 90, 'days', 1), '2027-04-15')
	assert.equal(occurrenceDate('2027-01-15', 90, 'days', 4), '2028-01-10')
	assert.equal(occurrenceDate('2027-03-01', 365, 'days', 1), '2028-02-29') // 2028 is a leap year
	assert.equal(occurrenceDate('2028-03-01', 365, 'days', 1), '2029-03-01')
})

test('month ends: a task on the 31st clamps to shorter months without drifting', () => {
	const s = { startDate: '2027-01-31', every: 1, unit: 'months', occurrence: 0 }
	assert.deepEqual(upcomingDates(s, 5), ['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30', '2027-05-31'])
	assert.equal(occurrenceDate('2028-01-31', 1, 'months', 1), '2028-02-29') // leap February
	assert.equal(occurrenceDate('2027-11-30', 3, 'months', 1), '2028-02-29')
	assert.equal(occurrenceDate('2027-10-31', 2, 'months', 1), '2027-12-31')
	assert.equal(occurrenceDate('2027-12-15', 1, 'months', 1), '2028-01-15') // crosses the year
})

test('leap years: Feb 29 yearly falls on Feb 28, then Feb 29 again in the next leap year', () => {
	const s = { startDate: '2028-02-29', every: 1, unit: 'years', occurrence: 0 }
	assert.deepEqual(upcomingDates(s, 5), ['2028-02-29', '2029-02-28', '2030-02-28', '2031-02-28', '2032-02-29'])
	assert.equal(occurrenceDate('2027-06-01', 1, 'years', 1), '2028-06-01')
})

test('bad start dates and units are refused', () => {
	assert.throws(() => occurrenceDate('2027-02-30', 1, 'days', 1))
	assert.throws(() => occurrenceDate('2027-01-01', 1, 'weeks', 1))
})

test(`a task comes due at ${DUE_HOUR} AM Central on its date, not before`, () => {
	const s = { startDate: '2027-01-10', every: 90, unit: 'days', occurrence: 0 }
	assert.equal(dueNow(s, at('2027-01-10T12:59:00Z')), null) // 6:59 AM CST
	assert.deepEqual(dueNow(s, at('2027-01-10T13:00:00Z')), { due: '2027-01-10', missed: 0, nextOccurrence: 1, nextDue: '2027-04-10' })
	// Daylight saving time: 7 AM CDT is 12:00 UTC
	const summer = { startDate: '2027-07-01', every: 1, unit: 'years', occurrence: 0 }
	assert.equal(dueNow(summer, at('2027-07-01T11:59:00Z')), null)
	assert.ok(dueNow(summer, at('2027-07-01T12:00:00Z')))
})

test('paused and deleted schedules are never due', () => {
	const s = { startDate: '2027-01-10', every: 1, unit: 'days', occurrence: 0 }
	assert.equal(dueNow({ ...s, paused: true }, at('2027-02-01T18:00:00Z')), null)
	assert.equal(dueNow({ ...s, active: false }, at('2027-02-01T18:00:00Z')), null)
})

test('missed runs file only the latest date', () => {
	const s = { startDate: '2027-01-01', every: 7, unit: 'days', occurrence: 0 }
	// Server was off from Jan 1 to the afternoon of Jan 23: Jan 1, 8, 15 and 22 are past due
	assert.deepEqual(dueNow(s, at('2027-01-23T20:00:00Z')), { due: '2027-01-22', missed: 3, nextOccurrence: 4, nextDue: '2027-01-29' })
})

// ---------- The job itself, with fake models ----------

function fakeDeps({ onCall } = {}) {
	const tickets = []
	const schedules = []
	const notified = []
	let lockChain = Promise.resolve()
	const Ticket = {
		create: async (doc) => {
			await new Promise((r) => setImmediate(r)) // let concurrent runs interleave
			if (tickets.some((t) => String(t.scheduleId) === String(doc.scheduleId) && t.scheduleDue === doc.scheduleDue)) {
				const err = new Error('E11000 duplicate key'); err.code = 11000; throw err
			}
			const t = { _id: `t${tickets.length + 1}`, ...doc }
			tickets.push(t)
			return t
		},
	}
	const MaintenanceSchedule = {
		find: async () => schedules.filter((s) => s.active !== false && !s.paused).map((s) => ({ ...s })),
		findOneAndUpdate: async (match, update) => {
			await new Promise((r) => setImmediate(r))
			const s = schedules.find((x) => x._id === match._id && (x.occurrence ?? 0) === match.occurrence)
			if (!s) return null
			Object.assign(s, update.$set)
			return { ...s }
		},
		updateOne: async (match, update) => Object.assign(schedules.find((x) => x._id === match._id), update.$set),
	}
	const deps = {
		'app/models/tickets': Ticket,
		'app/models/maintenanceSchedule': MaintenanceSchedule,
		'app/models/services': { findOne: async ({ name }) => ({ name, teamId: name === 'unowned' ? null : 'HVAC' }) },
		'app/models/team': { findOne: async () => ({ _id: 'team-hvac', name: 'HVAC' }) },
		'app/helpers/shifts': {
			withTeamLock: (id, fn) => (lockChain = lockChain.then(fn, fn)),
			onCallAssignee: async () => (onCall ? onCall() : { responder: { _id: 'u-tim', name: 'Tim' }, role: 'primary', loads: [] }),
		},
		'app/helpers/notify': { notifyAssigned: async (ticket, userId) => notified.push({ ticket: ticket._id, userId }) },
	}
	return { deps, tickets, schedules, notified }
}

const baseSchedule = (extra = {}) => ({
	_id: 's1', title: 'Replace HVAC filters', description: 'Swap the filters in every air handler', service: 'ac repair',
	location: 'Building A', every: 90, unit: 'days', startDate: '2027-01-10', nextDue: '2027-01-10', occurrence: 0,
	severity: 2, safetyCritical: false, createdBy: 'u-admin', ...extra,
})

test('running the job twice (even at the same moment) files no duplicate', async () => {
	const f = fakeDeps()
	const { runMaintenance } = load('app/helpers/maintenance', f.deps)
	f.schedules.push(baseSchedule())
	const now = at('2027-01-10T15:00:00Z')
	const [a, b] = await Promise.all([runMaintenance(now), runMaintenance(now)])
	assert.equal(a + b, 1)
	assert.equal(await runMaintenance(now), 0)
	assert.equal(f.tickets.length, 1)
	assert.equal(f.tickets[0].scheduleDue, '2027-01-10')
	assert.equal(f.schedules[0].nextDue, '2027-04-10')
})

test('the unique (schedule, due date) pair stops a duplicate even if the schedule was not moved on', async () => {
	const f = fakeDeps()
	const { fileDue } = load('app/helpers/maintenance', f.deps)
	const s = baseSchedule()
	f.schedules.push(s)
	const plan = { due: '2027-01-10', missed: 0, nextOccurrence: 1, nextDue: '2027-04-10' }
	assert.ok(await fileDue({ ...s }, plan, at('2027-01-10T15:00:00Z')))
	f.schedules[0].occurrence = 0 // pretend the move-on was lost
	assert.equal(await fileDue({ ...s }, plan, at('2027-01-10T15:00:00Z')), null)
	assert.equal(f.tickets.length, 1)
})

test('a due task goes to whoever is on call and they are notified', async () => {
	const f = fakeDeps()
	const { runMaintenance } = load('app/helpers/maintenance', f.deps)
	f.schedules.push(baseSchedule())
	await runMaintenance(at('2027-01-10T15:00:00Z'))
	const t = f.tickets[0]
	assert.equal(t.assignedTo, 'u-tim')
	assert.equal(t.status, 'Open')
	assert.equal(t.title, 'Preventive: Replace HVAC filters')
	assert.equal(t.unit, 'Building A')
	assert.equal(t.userPosted, 'u-admin')
	assert.deepEqual(f.notified, [{ ticket: t._id, userId: 'u-tim' }])
	assert.deepEqual(t.events.map((e) => e.type), ['scheduled', 'auto_assigned'])
})

test('the 3-incident limit: the secondary gets it when the primary is full, nobody when both are', async () => {
	const secondary = fakeDeps({ onCall: () => ({ responder: { _id: 'u-jane', name: 'Jane' }, role: 'secondary', loads: [] }) })
	let m = load('app/helpers/maintenance', secondary.deps)
	secondary.schedules.push(baseSchedule())
	await m.runMaintenance(at('2027-01-10T15:00:00Z'))
	assert.equal(secondary.tickets[0].assignedTo, 'u-jane')
	assert.match(secondary.tickets[0].events[1].comment, /secondary on call/)

	const full = fakeDeps({ onCall: () => ({ responder: null, reason: 'at-capacity', loads: [{}, {}] }) })
	m = load('app/helpers/maintenance', full.deps)
	full.schedules.push(baseSchedule())
	await m.runMaintenance(at('2027-01-10T15:00:00Z'))
	assert.equal(full.tickets[0].assignedTo, undefined)
	assert.match(full.tickets[0].events[1].comment, /already has 3 open incidents/)
	assert.equal(full.notified.length, 0)
})

test('safety-critical tasks escalate from their due time; others are marked not to escalate', async () => {
	const f = fakeDeps()
	const { runMaintenance } = load('app/helpers/maintenance', f.deps)
	f.schedules.push(baseSchedule({ _id: 'smoke', safetyCritical: true, severity: 4 }), baseSchedule({ _id: 'filters' }))
	// The job runs 3 hours late (10 AM CST)
	const now = at('2027-01-10T16:00:00Z')
	await runMaintenance(now)
	const smoke = f.tickets.find((t) => t.scheduleId === 'smoke')
	const filters = f.tickets.find((t) => t.scheduleId === 'filters')
	assert.equal(smoke.safetyCritical, true)
	assert.equal(smoke.escalationClockAt.toISOString(), '2027-01-10T13:00:00.000Z') // overdue since 7 AM
	assert.equal(filters.safetyCritical, false)
})

test('escalation skips preventive tasks that are not safety-critical', () => {
	const fs = require('fs')
	const src = fs.readFileSync(require('path').join(__dirname, '../app/helpers/escalation.js'), 'utf8')
	assert.match(src, /safetyCritical: \{ \$ne: false \}/)
})

test("the schedule form's date preview uses exactly the scheduler's rule", async () => {
	const path = require('path')
	const { pathToFileURL } = require('url')
	const web = await import(pathToFileURL(path.join(__dirname, '../../frontend/src/utils/recurrence.js')).href)
	const starts = ['2027-01-31', '2028-02-29', '2027-03-01', '2027-11-30', '2027-12-31', '2026-06-15']
	for (const start of starts) {
		for (const [every, unit] of [[1, 'days'], [30, 'days'], [90, 'days'], [365, 'days'], [1, 'months'], [3, 'months'], [1, 'years'], [2, 'years']]) {
			for (let n = 0; n < 12; n++) {
				assert.equal(web.occurrenceDate(start, every, unit, n), occurrenceDate(start, every, unit, n), `${start} every ${every} ${unit} #${n}`)
			}
		}
	}
})
