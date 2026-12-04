// Sprint 5 Analytics tab: the numbers match hand-calculated values
const test = require('node:test')
const assert = require('node:assert/strict')
const { load } = require('./stub')
const { q } = require('./fakes')

const D = (s) => new Date(s)
const users = [
	{ _id: 'u1', name: 'Ana', team: 'HVAC', active: true, createdAt: D('2026-09-01') },
	{ _id: 'u2', name: 'Ben', team: 'OIT', active: false, createdAt: D('2026-12-02') },
	{ _id: 'u3', name: 'Cy', team: 'HVAC', active: true, createdAt: D('2026-12-03') },
	{ _id: 'u4', name: 'Res', team: 'user', createdAt: D('2026-10-01') },
]
const services = [{ name: 'ac repair', teamId: 'HVAC', active: true }, { name: 'wifi', teamId: 'OIT', active: false }, { name: 'plumbing', teamId: 'PL', active: true }]
const sc = (to, at, actor) => ({ type: 'status_change', to, createdAt: D(at), actor })
const tickets = [
	{ _id: 't1', service: 'ac repair', severity: 3, status: 'Closed', createdAt: D('2026-11-10T10:00:00Z'), active: true,
		events: [{ type: 'escalated', level: 1, createdAt: D('2026-11-10T10:15:00Z') }, sc('Acknowledged', '2026-11-10T10:30:00Z', 'u1'), sc('Resolved', '2026-11-10T12:00:00Z', 'u1')] },
	// 9 PM on Nov 30 in Austin: November, not December
	{ _id: 't2', service: 'wifi', severity: 2, status: 'Open', createdAt: D('2026-12-01T03:00:00Z'), active: true, events: [] },
	{ _id: 't3', service: 'wifi', severity: 4, status: 'Resolved', createdAt: D('2026-12-02T15:00:00Z'), active: true,
		events: [{ type: 'escalated', level: 1, createdAt: D('2026-12-02T15:10:00Z') }, { type: 'escalated', level: 2, skipped: true, createdAt: D('2026-12-02T15:20:00Z') }, { type: 'final_escalation', level: 3, createdAt: D('2026-12-02T15:30:00Z') }, sc('Acknowledged', '2026-12-02T16:00:00Z', 'u2'), sc('Resolved', '2026-12-02T19:00:00Z', 'u2')] },
	{ _id: 't4', service: 'wifi', severity: 4, status: 'Resolved', createdAt: D('2026-12-05T15:00:00Z'), active: false,
		events: [sc('Acknowledged', '2026-12-05T15:10:00Z', 'u2'), sc('Resolved', '2026-12-05T16:00:00Z', 'u1'), sc('Open', '2026-12-05T17:00:00Z', 'u4'), sc('Acknowledged', '2026-12-05T17:10:00Z', 'u2'), sc('Resolved', '2026-12-05T18:00:00Z', 'u2')] },
	{ _id: 't5', service: 'ac repair', severity: 1, status: 'Investigating', createdAt: D('2026-12-10T15:00:00Z'), active: true, events: [sc('Acknowledged', '2026-12-10T15:20:00Z', 'u3')] },
	{ _id: 't6', service: 'plumbing', severity: 2, status: 'Resolved', createdAt: D('2026-12-11T15:00:00Z'), acknowledgedAt: D('2026-12-11T16:00:00Z'), resolvedAt: D('2026-12-11T20:00:00Z'), assignedTo: 'u3', active: true },
]
const { buildAnalytics } = load('app/helpers/analytics', {
	'app/models/tickets': { find: () => q(tickets) },
	'app/models/services': { find: () => q(services) },
	'app/models/user': {
		find: (f) => q(f._id ? users.filter((u) => f._id.$in.includes(u._id)) : users),
		countDocuments: async (f) => (!Object.keys(f).length ? users.length : f.active === false ? users.filter((u) => u.active === false).length
			: users.filter((u) => u.createdAt >= f.createdAt.$gte && u.createdAt < f.createdAt.$lt).length),
	},
})

test('analytics for Dec 15, 2026 match the hand calculation', async () => {
	const a = await buildAnalytics(D('2026-12-15T18:00:00Z'))
	assert.equal(a.month.start.toISOString(), '2026-12-01T06:00:00.000Z') // midnight Central
	assert.deepEqual(a.users, { total: 4, deleted: 1, active: 3, newThisMonth: 2 })
	assert.equal(a.incidents.allTime, 6) // deleted incidents still count
	assert.equal(a.incidents.thisMonth, 4) // t3-t6; t2 was filed in November Central time
	// MTTA all time: 30, 60, 10, 20, 60 -> 36 min. MTTR: 120, 240, 60 (first fix), 300 -> 180 min
	assert.equal(a.timing.allTime.acknowledge.meanMinutes, 36)
	assert.equal(a.timing.allTime.resolve.meanMinutes, 180)
	assert.equal(a.timing.thisMonth.acknowledge.meanMinutes, 37.5)
	assert.equal(a.timing.thisMonth.resolve.meanMinutes, 200)
	assert.deepEqual(a.topServices.map((s) => [s.name, s.count, s.deleted]), [['wifi', 2, true], ['ac repair', 1, false], ['plumbing', 1, false]])
	assert.deepEqual(a.topResponders.map((r) => [r.name, r.resolved, r.deleted]), [['Ben', 2, true], ['Cy', 1, false]])
	assert.deepEqual(a.severityThisMonth.map((s) => s.count), [1, 1, 0, 2])
	assert.equal(a.escalations.allTime, 4)
	assert.equal(a.escalations.thisMonth, 3)
	assert.deepEqual(a.escalations.tiers, [{ tier: '1', allTime: 2, thisMonth: 1 }, { tier: '2', allTime: 1, thisMonth: 1 }, { tier: 'final', allTime: 1, thisMonth: 1 }])
})
