// Due-date math for preventive maintenance (helpers/dueDates.js). No database needed.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const { dueOn, nextDueAfter } = createRequire(import.meta.url)('../../app/helpers/dueDates.js')
const day = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(d)
const hour = (d) => Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hour: 'numeric', hourCycle: 'h23' }).format(d))

test('due at 8:00 AM Central on the day', () => {
  assert.equal(day(dueOn('2026-12-02')), '2026-12-02')
  assert.equal(hour(dueOn('2026-12-02')), 8)
  assert.equal(hour(dueOn('2026-07-02')), 8) // daylight saving time too
})

test('30, 90 and 365 days', () => {
  const start = dueOn('2026-01-15')
  assert.equal(day(nextDueAfter(start, 30, start)), '2026-02-14')
  assert.equal(day(nextDueAfter(start, 90, start)), '2026-04-15')
  assert.equal(day(nextDueAfter(start, 365, start)), '2027-01-15')
})

test('month ends and leap years', () => {
  assert.equal(day(nextDueAfter(dueOn('2027-01-31'), 30, dueOn('2027-01-31'))), '2027-03-02')
  assert.equal(day(nextDueAfter(dueOn('2028-02-28'), 1, dueOn('2028-02-28'))), '2028-02-29') // 2028 is a leap year
  assert.equal(day(nextDueAfter(dueOn('2027-02-28'), 1, dueOn('2027-02-28'))), '2027-03-01')
})

test('stays at 8 AM across daylight saving changes', () => {
  const next = nextDueAfter(dueOn('2026-10-30'), 7, dueOn('2026-10-30')) // clocks change Nov 1
  assert.equal(day(next), '2026-11-06')
  assert.equal(hour(next), 8)
})

test('missed dates are skipped: one step past now, not a pile', () => {
  const now = dueOn('2026-12-02')
  const next = nextDueAfter(dueOn('2026-05-16'), 90, now) // due 5/16, 8/14, 11/12 all missed
  assert.equal(day(next), '2027-02-10')
  assert.ok(next > now)
})
