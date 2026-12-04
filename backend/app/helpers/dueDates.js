// Due dates for preventive maintenance (no database needed, so it's easy to unit test).
// Tasks are due at 8:00 AM Central. Days are counted on the Central calendar, so month ends,
// leap years and daylight saving never make a task drift.
const { centralDate, centralMoment, addDays } = require('./time')

const DUE_HOUR = 8

// The due time on a given day (YYYY-MM-DD)
const dueOn = (day) => centralMoment(day, DUE_HOUR)

// The first due time after `now`, stepping everyDays at a time from `due`.
// Missed dates (e.g. the server was down) are skipped, so a late run files one incident, not a pile.
function nextDueAfter(due, everyDays, now = new Date()) {
	let day = centralDate(due)
	let next
	do {
		day = addDays(day, everyDays)
		next = dueOn(day)
	} while (next <= now)
	return next
}

module.exports = { DUE_HOUR, dueOn, nextDueAfter }
