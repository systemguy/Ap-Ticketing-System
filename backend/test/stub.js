// Test helper: load a backend module with some of its dependencies swapped for fakes, so unit tests
// run without a database. Paths are relative to backend/, e.g. 'app/models/tickets'.
const path = require('path')
const Module = require('module')

const ROOT = path.join(__dirname, '..')
const resolve = (rel) => require.resolve(path.join(ROOT, rel))

// load('app/helpers/maintenance', { 'app/models/tickets': fakeTicket, ... })
function load(target, fakes = {}) {
	const saved = new Map()
	// Fresh copies of everything under app/, so fakes from another test don't leak in
	for (const key of Object.keys(require.cache)) {
		if (key.startsWith(path.join(ROOT, 'app'))) delete require.cache[key]
	}
	// The real database module throws without MONGODB_URI; models never connect in tests
	const fakesWithDb = { database: require('mongoose'), ...fakes }
	for (const [rel, fake] of Object.entries(fakesWithDb)) {
		const file = resolve(rel)
		saved.set(file, require.cache[file])
		const m = new Module(file)
		m.filename = file
		m.loaded = true
		m.exports = fake
		require.cache[file] = m
	}
	const loaded = require(resolve(target))
	return loaded
}

module.exports = { load, ROOT }
