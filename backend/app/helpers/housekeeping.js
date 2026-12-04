// Sprint 5 background jobs, every minute (HOUSEKEEPING_INTERVAL_MS, 0 turns them off):
//   - close Resolved incidents nobody confirmed or reopened within 72 hours (helpers/closure.js)
//   - file preventive maintenance tasks that have come due (helpers/maintenance.js)
const { runAutoClose } = require('./closure')
const { runMaintenance } = require('./maintenance')

function startHousekeeping() {
	const every = Number(process.env.HOUSEKEEPING_INTERVAL_MS ?? 60000)
	if (!every) return null
	let running = false
	const tick = async () => {
		if (running) return
		running = true
		try {
			const closed = await runAutoClose()
			if (closed) console.log(`[closure] ${closed} resolved incident${closed === 1 ? '' : 's'} closed automatically after 72 hours`)
			const filed = await runMaintenance()
			if (filed) console.log(`[maintenance] ${filed} preventive task${filed === 1 ? '' : 's'} filed`)
		} catch (err) {
			console.error('[housekeeping] run failed:', err.message)
		} finally {
			running = false
		}
	}
	setTimeout(tick, 8000)
	return setInterval(tick, every)
}

module.exports = { startHousekeeping }
