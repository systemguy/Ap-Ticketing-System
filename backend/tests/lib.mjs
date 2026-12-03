// Shared helpers for the end-to-end tests. They run against a LOCAL backend and a local MongoDB in
// Docker (never the live site) and change its data freely. See tests/README.md.
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

export const API = process.env.API ?? 'http://localhost:3000'
export const PW = process.env.SEED_PASSWORD
export const BACKEND = fileURLToPath(new URL('..', import.meta.url))
const CONTAINER = process.env.MONGO_CONTAINER ?? 'ap-mongo-test'
const DB = process.env.MONGO_DB ?? 'ap_ticketing_test'

if (!PW) throw new Error('Set SEED_PASSWORD (the password the seed script gives every account)')

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
export const mongo = (js) => execFileSync('docker', ['exec', CONTAINER, 'mongosh', DB, '--quiet', '--eval', js]).toString().trim()

export async function call(method, path, token, body) {
  const res = await fetch(API + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) })
  let data = null
  try { data = await res.json() } catch { /* empty body */ }
  return { status: res.status, data }
}
export const login = async (email) => (await call('POST', '/login', null, { email, password: PW })).data?.token
export const err = (r) => (Array.isArray(r.data?.error) ? r.data.error.join(' | ') : r.data?.error) || ''
export const probs = (r) => (r.data?.problems || []).join(' | ')
export const file = (token, title, service = 'ac repair', severity = 2, extra = {}) =>
  call('POST', '/tickets/create', token, { title, description: title, service, severity, unit: '101', type: service, ...extra })
// { 'tim.walker': '<id>', ... } for every account
export const userIds = () => JSON.parse(mongo(`JSON.stringify(Object.fromEntries(db.users.find({},{email:1}).toArray().map(u=>[u.email.split('@')[0], u._id.toString()])))`))

// Pass/fail bookkeeping: each suite calls check(), then done()
const results = []
export function check(name, cond, detail = '') {
  results.push({ name, pass: Boolean(cond) })
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`)
}
export function done() {
  const failed = results.filter((x) => !x.pass)
  console.log(`\n${results.length - failed.length}/${results.length} passed`)
  if (failed.length) process.exitCode = 1
}
