// Small in-memory stand-ins for Mongoose models and an HTTP helper for route tests
const express = require('express')

// A query result you can chain .select() / .populate() / .lean() / .sort() / .limit() on, then await
function q(value) {
	const chain = {
		select: () => chain, populate: () => chain, lean: () => chain, sort: () => chain, limit: () => chain,
		then: (ok, bad) => Promise.resolve(typeof value === 'function' ? value() : value).then(ok, bad),
	}
	return chain
}

// Applies the parts of a Mongo update the routes use
function applyUpdate(doc, update) {
	Object.assign(doc, update.$set || {})
	for (const k of Object.keys(update.$unset || {})) delete doc[k]
	for (const [k, by] of Object.entries(update.$inc || {})) doc[k] = (doc[k] || 0) + by
	for (const [k, v] of Object.entries(update.$push || {})) {
		doc[k] = doc[k] || []
		if (v && v.$each) doc[k].push(...v.$each)
		else doc[k].push(v)
	}
	return doc
}

const matches = (doc, match) => Object.entries(match).every(([k, v]) => {
	if (v && typeof v === 'object' && '$in' in v) return v.$in.includes(doc[k])
	return String(doc[k]) === String(v)
})

// Fake authentication: the X-Test-User header says who is logged in (and their team)
const fakeAuth = (req, res, next) => {
	req.accountId = req.headers['x-test-user']
	req.team = req.headers['x-test-team'] || 'user'
	next()
}

// Mounts a controller on a throwaway server; returns call(method, path, body, user)
async function serve(controller) {
	const app = express()
	app.use(express.json())
	controller(app)
	const server = await new Promise((r) => { const s = app.listen(0, () => r(s)) })
	const base = `http://127.0.0.1:${server.address().port}`
	const call = async (method, path, body, user = 'u-res', team = 'user') => {
		const res = await fetch(base + path, {
			method,
			headers: { 'content-type': 'application/json', 'x-test-user': user, 'x-test-team': team },
			body: body === undefined ? undefined : JSON.stringify(body),
		})
		return { status: res.status, body: await res.json().catch(() => ({})) }
	}
	return { call, close: () => server.close() }
}

module.exports = { q, applyUpdate, matches, fakeAuth, serve }
