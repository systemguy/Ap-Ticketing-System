// QR Codes for Assets (proposal: unit + acceptance tests)
const test = require('node:test')
const assert = require('node:assert/strict')
const { load } = require('./stub')
const { q, fakeAuth, serve } = require('./fakes')

const { newAssetCode, isAssetCode, CODE_ALPHABET } = load('app/helpers/assetCodes')

test('codes are 8 characters with no look-alikes, and every new one is valid', () => {
	assert.equal(CODE_ALPHABET.length, 31)
	assert.doesNotMatch(CODE_ALPHABET, /[01ILO]/)
	const seen = new Set()
	for (let i = 0; i < 2000; i++) {
		const c = newAssetCode()
		assert.ok(isAssetCode(c), c)
		seen.add(c)
	}
	assert.equal(seen.size, 2000) // no repeats in practice (31^8 is about 850 billion)
	for (const bad of ['', 'ABC', 'K7QX4M2', 'K7QX4M2PP', 'k7qx4m2p', 'K7QX4M0P', 'K7QX4MOP', 'K7QX4MIP', null, 12345678]) {
		assert.equal(isAssetCode(bad), false, String(bad))
	}
})

const A1 = '650000000000000000000001'
const A2 = '650000000000000000000002'
const assets = [
	{ _id: A1, code: 'K7QX4M2P', name: 'Washer 3', kind: 'Washer', service: 'appliance repair', location: 'Laundry room, Building B', active: true },
	{ _id: A2, code: 'ZZZZ2222', name: 'Old gate motor', kind: 'Gate', service: 'gate repair', location: 'North gate', active: false, deletedAt: new Date('2026-10-01') },
]

function deps(created) {
	return {
		'app/models/asset': {
			findOne: ({ code }) => q(assets.find((a) => a.code === code) ?? null),
			findById: (id) => q(assets.find((a) => a._id === String(id)) ?? null),
		},
		'app/models/tickets': {
			create: async (doc) => { created.push(doc); return { ...doc, _id: 'new', toObject: () => doc } },
			find: () => q([]),
		},
		'app/models/services': {
			findOne: (f) => q(f.name === 'appliance repair' ? { name: 'appliance repair', teamId: 'Appliances', active: true } : null),
			find: () => q([]), exists: async () => true,
		},
		'app/models/team': { findOne: () => q({ _id: 'tm', name: 'Appliances' }), exists: async () => true, find: () => q([]) },
		'app/models/user': { findById: () => q({ name: 'Rita', role: 'user', team: 'user', active: true }), find: () => q([]) },
		'app/models/maintenanceSchedule': { find: () => q([]) },
		'app/middleware/authMiddleWare': fakeAuth,
		'app/helpers/managers': { managerScope: async () => ({ admin: false, auditor: false, staff: false, canManage: false, managedServices: new Set() }), manages: () => false },
		'app/helpers/shifts': { withTeamLock: (id, fn) => fn(), onCallAssignee: async () => ({ responder: null, reason: 'no-schedule', loads: [] }), MAX_ACTIVE: 3 },
		'app/helpers/notify': { notifyAssigned: async () => {}, notifyReporter: async () => {}, notifyReopened: async () => {} },
	}
}

test('a valid code opens the right asset (lowercase works too)', async (t) => {
	const api = await serve(load('app/controllers/assetControllers', deps([])))
	t.after(api.close)
	const r = await api.call('GET', '/assets/scan/K7QX4M2P')
	assert.equal(r.status, 200)
	assert.equal(r.body.asset._id, A1)
	assert.equal(r.body.asset.location, 'Laundry room, Building B')
	assert.deepEqual(r.body.service, { name: 'appliance repair', team: 'Appliances' })
	assert.equal((await api.call('GET', '/assets/scan/k7qx4m2p')).body.asset?._id, A1)
})

test('an unknown or badly formed code is a 404, a retired one a 410, with a readable error', async (t) => {
	const api = await serve(load('app/controllers/assetControllers', deps([])))
	t.after(api.close)
	for (const code of ['AAAAAAAA', 'not-a-code', '00000000']) {
		const r = await api.call('GET', `/assets/scan/${code}`)
		assert.equal(r.status, 404, code)
		assert.match(r.body.error, /doesn't match any equipment/)
	}
	const retired = await api.call('GET', '/assets/scan/ZZZZ2222')
	assert.equal(retired.status, 410)
	assert.match(retired.body.error, /has been retired/)
})

test('filing with a retired or unknown asset creates no incident', async (t) => {
	const created = []
	const api = await serve(load('app/controllers/ticketControllers', deps(created)))
	t.after(api.close)
	const base = { title: 'Washer leaking', description: 'Water on the floor', service: 'appliance repair', unit: 'Laundry', severity: 2 }
	const retired = await api.call('POST', '/tickets/create', { ...base, assetId: A2 })
	assert.equal(retired.status, 400)
	assert.match(retired.body.error, /retired/)
	const unknown = await api.call('POST', '/tickets/create', { ...base, assetId: '650000000000000000000099' })
	assert.equal(unknown.status, 400)
	const garbage = await api.call('POST', '/tickets/create', { ...base, assetId: 'nope' })
	assert.equal(garbage.status, 400)
	assert.equal(created.length, 0)
	// A live asset is saved on the incident
	const ok = await api.call('POST', '/tickets/create', { ...base, assetId: A1 })
	assert.equal(ok.status, 200)
	assert.equal(created.length, 1)
	assert.equal(String(created[0].assetId), A1)
})

test("an asset's history lists its incidents, newest first, with stats; residents don't see names", async (t) => {
	const history = [
		{ _id: 'h3', title: 'Washer won\'t drain', status: 'Open', severity: 2, createdAt: new Date('2026-11-20'), userPosted: 'u-x', assignedTo: { name: 'Ana' }, active: true },
		{ _id: 'h2', title: 'Preventive: check belts', status: 'Closed', severity: 1, createdAt: new Date('2026-09-01'), resolvedAt: new Date('2026-09-01T05:00:00Z'), scheduleId: 's1', userPosted: 'u-admin', active: true },
		{ _id: 'h1', title: 'Washer leaking', status: 'Closed', severity: 3, createdAt: new Date('2026-03-01T00:00:00Z'), resolvedAt: new Date('2026-03-01T02:00:00Z'), reopenCount: 1, rating: 4, userPosted: 'u-res', active: true },
	]
	const d = deps([])
	d['app/models/asset'].findById = (id) => q(assets.find((a) => a._id === String(id)) ?? null)
	d['app/models/tickets'].find = () => q(history)
	const api = await serve(load('app/controllers/assetControllers', d))
	t.after(api.close)
	const r = await api.call('GET', `/assets/${A1}`, undefined, 'u-res')
	assert.equal(r.status, 200)
	assert.deepEqual(r.body.history.map((h) => h._id), ['h3', 'h2', 'h1'])
	assert.deepEqual(r.body.history.map((h) => h.preventive), [false, true, false])
	assert.equal(r.body.history[0].assignedTo, undefined) // no names for residents
	assert.deepEqual(r.body.history.map((h) => h.canOpen), [false, false, true]) // only their own report
	assert.equal(r.body.stats.incidents, 3)
	assert.equal(r.body.stats.repairs, 2)
	assert.equal(r.body.stats.preventive, 1)
	assert.equal(r.body.stats.open, 1)
	assert.equal(r.body.stats.reopens, 1)
	assert.equal(r.body.stats.averageRating, 4)
	assert.equal(r.body.stats.meanResolveMinutes, (120 + 300) / 2)
})

test('only admins and team leads can add equipment', async (t) => {
	const api = await serve(load('app/controllers/assetControllers', deps([])))
	t.after(api.close)
	const r = await api.call('POST', '/assets', { name: 'Elevator 1', kind: 'Elevator', service: 'appliance repair', location: 'Lobby' })
	assert.equal(r.status, 403)
})
