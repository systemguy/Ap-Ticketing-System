// Closure Confirmation and Rating (proposal: unit + acceptance tests)
const test = require('node:test')
const assert = require('node:assert/strict')
const { load } = require('./stub')
const { q, applyUpdate, matches, fakeAuth, serve } = require('./fakes')

// ---------- Pure rules ----------
const closure = load('app/helpers/closure', { 'app/models/tickets': {} })

test('only a Resolved incident can be confirmed or reopened', () => {
	for (const status of ['Open', 'Acknowledged', 'Investigating', 'Closed']) {
		assert.equal(closure.canConfirmOrReopen({ status }), false, status)
	}
	assert.equal(closure.canConfirmOrReopen({ status: 'Resolved' }), true)
	assert.equal(closure.canConfirmOrReopen({ status: 'Resolved', active: false }), false) // deleted
})

test('a rating must be a whole number from 1 to 5', () => {
	for (const ok of [1, 2, 3, 4, 5]) assert.equal(closure.isValidRating(ok), true, String(ok))
	for (const bad of [0, 6, -1, 3.5, '4', NaN, null, undefined, true]) assert.equal(closure.isValidRating(bad), false, String(bad))
	assert.equal(closure.ratingProblem(undefined), null) // optional
	assert.match(closure.ratingProblem(7), /whole number from 1 to 5/)
})

test('automatic close at 72 hours, with a fake clock', () => {
	const resolvedAt = new Date('2027-03-01T10:00:00Z')
	const t = { status: 'Resolved', resolvedAt }
	assert.equal(closure.autoCloseAt(t).toISOString(), '2027-03-04T10:00:00.000Z')
	assert.equal(closure.isAutoCloseDue(t, new Date('2027-03-04T09:59:59Z')), false)
	assert.equal(closure.isAutoCloseDue(t, new Date('2027-03-04T10:00:00Z')), true)
	assert.equal(closure.isAutoCloseDue({ ...t, status: 'Closed' }, new Date('2027-03-09T00:00:00Z')), false)
})

test('the auto-close job closes exactly the Resolved tickets older than 72 hours', async () => {
	const tickets = [
		{ _id: 'a', status: 'Resolved', resolvedAt: new Date('2027-03-01T10:00:00Z') }, // 72 h exactly
		{ _id: 'b', status: 'Resolved', resolvedAt: new Date('2027-03-01T10:00:01Z') }, // 1 s short
		{ _id: 'c', status: 'Resolved', resolvedAt: new Date('2027-02-20T10:00:00Z'), active: false }, // deleted
		{ _id: 'd', status: 'Investigating', resolvedAt: new Date('2027-02-01T10:00:00Z') }, // reopened earlier
	]
	const Ticket = {
		updateMany: async (match, update) => {
			const hit = tickets.filter((t) => t.status === match.status && t.resolvedAt <= match.resolvedAt.$lte && t.active !== false)
			hit.forEach((t) => applyUpdate(t, update))
			return { modifiedCount: hit.length }
		},
	}
	const { runAutoClose } = load('app/helpers/closure', { 'app/models/tickets': Ticket })
	const now = new Date('2027-03-04T10:00:00Z')
	assert.equal(await runAutoClose(now), 1)
	assert.equal(tickets[0].status, 'Closed')
	assert.equal(tickets[0].events[0].type, 'auto_closed')
	assert.deepEqual(tickets.slice(1).map((t) => t.status), ['Resolved', 'Resolved', 'Investigating'])
	assert.equal(await runAutoClose(now), 0) // nothing left to do
})

test('reopened incidents come back one severity higher, up to Critical', () => {
	assert.deepEqual([1, 2, 3, 4].map(closure.raisedSeverity), [2, 3, 4, 4])
})

test('the technician is whoever resolved it last', () => {
	const t = { assignedTo: 'u-x', events: [
		{ type: 'status_change', to: 'Resolved', actor: 'u-ana' },
		{ type: 'reopened', actor: 'u-res' },
		{ type: 'status_change', to: 'Resolved', actor: { _id: 'u-ben', name: 'Ben' } },
	] }
	assert.equal(String(closure.lastResolver(t)), 'u-ben')
	assert.equal(closure.lastResolver({ assignedTo: 'u-x', events: [] }), 'u-x')
})

// ---------- Routes (acceptance), over fake models ----------

const T1 = '640000000000000000000001'
const T2 = '640000000000000000000002'

function world() {
	const users = {
		'u-res': { _id: 'u-res', name: 'Rita Resident', active: true },
		'u-other': { _id: 'u-other', name: 'Oscar Other', active: true },
		'u-ana': { _id: 'u-ana', name: 'Ana Tech', team: 'HVAC', active: true },
		'u-ben': { _id: 'u-ben', name: 'Ben Tech', team: 'HVAC', active: true },
		'u-gone': { _id: 'u-gone', name: 'Gone Tech', team: 'HVAC', active: false },
		'u-lead': { _id: 'u-lead', name: 'Lee Lead', team: 'HVAC', active: true },
	}
	const tickets = new Map()
	const notified = []
	const Ticket = {
		findById: (id) => q(() => tickets.get(String(id)) ?? null),
		findOneAndUpdate: (match, update) => q(() => {
			const t = tickets.get(String(match._id))
			if (!t) return null
			const { _id, ...rest } = match
			const statusOk = !rest.status || (typeof rest.status === 'object' ? rest.status.$in.includes(t.status) : t.status === rest.status)
			if (!statusOk) return null
			if (update.$set?.rating !== undefined && !Number.isInteger(update.$set.rating)) throw Object.assign(new Error('bad'), { name: 'ValidationError', errors: {} })
			return applyUpdate(t, update)
		}),
	}
	const user = {
		findById: (id) => q(() => users[String(id)] ?? null),
		find: () => q([]),
	}
	const deps = {
		'app/models/tickets': Ticket,
		'app/models/user': user,
		'app/models/team': { findOne: () => q({ _id: 'team-hvac', name: 'HVAC', lead: 'u-lead' }), find: () => q([]), exists: async () => true },
		'app/models/services': { findOne: () => q({ name: 'ac repair', teamId: 'HVAC' }), exists: async () => true, find: () => q([]) },
		'app/models/asset': { findById: () => q(null) },
		'app/middleware/authMiddleWare': fakeAuth,
		'app/helpers/shifts': {
			withTeamLock: (id, fn) => fn(),
			onCallAssignee: async () => ({ responder: users['u-ben'], role: 'primary', loads: [] }),
			MAX_ACTIVE: 3,
		},
		'app/helpers/notify': {
			notifyAssigned: async () => {},
			notifyReporter: async () => {},
			notifyReopened: async (ticket, userId, by, reason) => notified.push({ userId: String(userId), by, reason }),
		},
	}
	const resolved = (extra = {}) => ({
		_id: T1, title: 'AC not cooling', service: 'ac repair', unit: '4B', severity: 2, status: 'Resolved',
		userPosted: 'u-res', assignedTo: 'u-ana', resolvedAt: new Date(), reopenCount: 0, active: true,
		events: [{ type: 'status_change', from: 'Investigating', to: 'Resolved', actor: 'u-ana' }],
		...extra,
	})
	return { users, tickets, notified, deps, resolved }
}

test('only the reporter can confirm, reopen or rate', async (t) => {
	const w = world()
	w.tickets.set(T1, w.resolved())
	const api = await serve(load('app/controllers/ticketControllers', w.deps))
	t.after(api.close)
	for (const [method, path, body] of [
		['POST', `/tickets/${T1}/confirm`, {}],
		['POST', `/tickets/${T1}/reopen`, { reason: 'Still blowing warm air' }],
		['PUT', `/tickets/${T1}/rating`, { rating: 5 }],
	]) {
		for (const [who, team] of [['u-other', 'user'], ['u-ana', 'HVAC'], ['u-lead', 'HVAC']]) {
			const r = await api.call(method, path, body, who, team)
			assert.equal(r.status, 403, `${who} ${path}`)
		}
	}
	assert.equal(w.tickets.get(T1).status, 'Resolved')
})

test('confirming closes it, with an optional rating; only Resolved can be confirmed', async (t) => {
	const w = world()
	w.tickets.set(T1, w.resolved())
	w.tickets.set(T2, w.resolved({ _id: T2, status: 'Investigating' }))
	const api = await serve(load('app/controllers/ticketControllers', w.deps))
	t.after(api.close)
	assert.equal((await api.call('POST', `/tickets/${T1}/confirm`, { rating: 6 })).status, 400)
	assert.equal((await api.call('POST', `/tickets/${T1}/confirm`, { rating: 4.5 })).status, 400)
	assert.equal(w.tickets.get(T1).status, 'Resolved') // a bad rating changes nothing
	const ok = await api.call('POST', `/tickets/${T1}/confirm`, { rating: 4 })
	assert.equal(ok.status, 200)
	const t1 = w.tickets.get(T1)
	assert.equal(t1.status, 'Closed')
	assert.ok(t1.confirmedAt && t1.closedAt)
	assert.equal(t1.rating, 4)
	assert.deepEqual(t1.events.slice(-2).map((e) => e.type), ['confirmed', 'rated'])
	assert.equal((await api.call('POST', `/tickets/${T1}/confirm`, {})).status, 409) // already Closed
	assert.equal((await api.call('POST', `/tickets/${T2}/confirm`, {})).status, 409) // not Resolved yet
	assert.equal((await api.call('POST', `/tickets/${T2}/reopen`, { reason: 'Still broken today' })).status, 409)
})

test('a reopen goes back to the same technician, one severity higher, and they are notified', async (t) => {
	const w = world()
	// Ana resolved it; Ben is on call now. It must go back to Ana.
	w.tickets.set(T1, w.resolved({ escalationLevel: 2, escalationExhaustedAt: new Date() }))
	const api = await serve(load('app/controllers/ticketControllers', w.deps))
	t.after(api.close)
	assert.equal((await api.call('POST', `/tickets/${T1}/reopen`, { reason: 'short' })).status, 400) // reason too short
	const r = await api.call('POST', `/tickets/${T1}/reopen`, { reason: 'Still blowing warm air tonight' })
	assert.equal(r.status, 200)
	const t1 = w.tickets.get(T1)
	assert.equal(t1.status, 'Open')
	assert.equal(String(t1.assignedTo), 'u-ana')
	assert.equal(t1.severity, 3)
	assert.equal(t1.reopenCount, 1)
	assert.equal(t1.escalationLevel, 0)
	assert.equal(t1.escalationExhaustedAt, undefined)
	assert.equal(t1.resolved, false)
	assert.equal(t1.events.at(-1).type, 'reopened')
	assert.equal(t1.events.at(-1).comment, 'Still blowing warm air tonight')
	assert.deepEqual(w.notified, [{ userId: 'u-ana', by: 'Rita Resident', reason: 'Still blowing warm air tonight' }])
})

test('if the technician who fixed it was deleted, a reopen goes to whoever is on call', async (t) => {
	const w = world()
	w.tickets.set(T1, w.resolved({ assignedTo: 'u-gone', events: [{ type: 'status_change', to: 'Resolved', actor: 'u-gone' }] }))
	const api = await serve(load('app/controllers/ticketControllers', w.deps))
	t.after(api.close)
	assert.equal((await api.call('POST', `/tickets/${T1}/reopen`, { reason: 'Leak is back again' })).status, 200)
	assert.equal(String(w.tickets.get(T1).assignedTo), 'u-ben')
})

test('ratings can be added or changed later on a Closed incident, but not before it is resolved', async (t) => {
	const w = world()
	w.tickets.set(T1, w.resolved({ status: 'Closed' }))
	w.tickets.set(T2, w.resolved({ _id: T2, status: 'Open' }))
	const api = await serve(load('app/controllers/ticketControllers', w.deps))
	t.after(api.close)
	assert.equal((await api.call('PUT', `/tickets/${T1}/rating`, { rating: 2 })).status, 200)
	assert.equal((await api.call('PUT', `/tickets/${T1}/rating`, { rating: 5 })).status, 200)
	assert.equal(w.tickets.get(T1).rating, 5)
	assert.equal((await api.call('PUT', `/tickets/${T1}/rating`, {})).status, 400)
	assert.equal((await api.call('PUT', `/tickets/${T2}/rating`, { rating: 3 })).status, 409)
})

test('a solver cannot close or reopen a Resolved ticket; the team lead still can', async (t) => {
	const w = world()
	w.tickets.set(T1, w.resolved())
	w.deps['app/models/services'] = { findOne: () => q({ name: 'ac repair', teamId: 'HVAC' }), exists: async () => true, find: () => q([]) }
	const api = await serve(load('app/controllers/ticketControllers', w.deps))
	t.after(api.close)
	const r = await api.call('PUT', `/tickets/update/${T1}`, { status: 'Closed' }, 'u-ana', 'HVAC')
	assert.equal(r.status, 409)
	assert.match(r.body.error, /waiting for the reporter/)
	assert.equal(w.tickets.get(T1).status, 'Resolved')
	// The team lead closes it on the reporter's behalf (e.g. the reporter's account was deleted)
	const lead = await api.call('PUT', `/tickets/update/${T1}`, { status: 'Closed' }, 'u-lead', 'HVAC')
	assert.equal(lead.status, 200)
	assert.equal(w.tickets.get(T1).status, 'Closed')
})

// ---------- Dashboard numbers, against hand-calculated values ----------

test('reopen rate and average rating per technician and team match hand-calculated numbers', async () => {
	const users = [
		{ _id: 'u-ana', name: 'Ana', team: 'HVAC', active: true },
		{ _id: 'u-ben', name: 'Ben', team: 'HVAC', active: false },
		{ _id: 'u-pat', name: 'Pat', team: 'Plumbing', active: true },
	]
	const { fixQuality } = load('app/helpers/analytics', {
		'app/models/tickets': {}, 'app/models/services': {},
		'app/models/user': { find: (f) => q(users.filter((u) => f._id.$in.includes(u._id))) },
	})
	const rs = (actor) => ({ type: 'status_change', to: 'Resolved', actor })
	const reopen = { type: 'reopened', actor: 'u-res' }
	const tickets = [
		// Ana resolves, reporter reopens, Ana resolves again, rated 2  -> Ana 2 resolutions, 1 reopened, rating 2
		{ service: 'ac repair', rating: 2, events: [rs('u-ana'), reopen, rs('u-ana')] },
		// Ana resolves, reopened, Ben resolves, rated 5             -> Ana +1 res +1 reopened; Ben 1 res, rating 5
		{ service: 'ac repair', rating: 5, events: [rs('u-ana'), reopen, rs('u-ben')] },
		// Ana resolves, rated 4                                     -> Ana +1 res, rating 4
		{ service: 'ac repair', rating: 4, events: [rs('u-ana')] },
		// Pat resolves, no rating                                   -> Pat 1 res
		{ service: 'pipe repairs', events: [rs('u-pat')] },
		// Pat resolves, reopened (still open)                       -> Pat +1 res +1 reopened
		{ service: 'pipe repairs', events: [rs('u-pat'), reopen] },
		// Never resolved, two reopens can't happen; no counts
		{ service: 'pipe repairs', events: [{ type: 'created', actor: 'u-res' }] },
	]
	const services = new Map([['ac repair', { teamId: 'HVAC' }], ['pipe repairs', { teamId: 'Plumbing' }]])
	const qy = await fixQuality(tickets, services)
	const ana = qy.technicians.find((x) => x.name === 'Ana')
	const ben = qy.technicians.find((x) => x.name === 'Ben')
	const pat = qy.technicians.find((x) => x.name === 'Pat')
	// Ana: resolutions 4 (2 + 1 + 1), reopened 2 -> 50%; ratings 2 and 4 -> 3.0
	assert.deepEqual([ana.resolutions, ana.reopened, ana.reopenRate, ana.ratings, ana.averageRating], [4, 2, 0.5, 2, 3])
	// Ben (deleted, still counts): 1 resolution, 0 reopened, rating 5
	assert.deepEqual([ben.resolutions, ben.reopened, ben.reopenRate, ben.averageRating, ben.deleted], [1, 0, 0, 5, true])
	// Pat: 2 resolutions, 1 reopened -> 50%, no ratings
	assert.deepEqual([pat.resolutions, pat.reopened, pat.reopenRate, pat.ratings, pat.averageRating], [2, 1, 0.5, 0, null])
	const hvac = qy.teams.find((x) => x.name === 'HVAC')
	const plumbing = qy.teams.find((x) => x.name === 'Plumbing')
	// HVAC: 5 resolutions, 2 reopened -> 40%; ratings 2, 5, 4 -> 11/3
	assert.equal(hvac.resolutions, 5)
	assert.equal(hvac.reopened, 2)
	assert.equal(hvac.reopenRate, 0.4)
	assert.equal(hvac.averageRating, 11 / 3)
	assert.deepEqual([plumbing.resolutions, plumbing.reopened], [2, 1])
	// Overall: 7 resolutions, 3 reopened; 3 ratings averaging 11/3
	assert.deepEqual([qy.overall.resolutions, qy.overall.reopened, qy.overall.ratings], [7, 3, 3])
	assert.equal(qy.overall.averageRating, 11 / 3)
})
