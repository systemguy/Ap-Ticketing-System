// Sprint 5: who manages what. Admins manage everything; a team lead manages the assets and
// preventive maintenance of the services their teams own.
const User = require('../models/user')
const Service = require('../models/services')
const { teamsLedBy } = require('./tickets')

// { me, admin, auditor, staff, ledTeams, managedServices: Set | null (null = all) }
async function managerScope(req) {
	const me = await User.findById(req.accountId).select('name role team active')
	const admin = me?.role === 'admin' && me.active !== false
	const auditor = me?.role === 'auditor' && me.active !== false
	const ledTeams = admin ? [] : await teamsLedBy(req.accountId)
	const managedServices = admin ? null
		: new Set((await Service.find({ teamId: { $in: ledTeams } }).select('name')).map((s) => s.name))
	const staff = Boolean(me?.team) && me.team !== 'user'
	return { me, admin, auditor, staff, ledTeams, managedServices, canManage: admin || ledTeams.length > 0 }
}

// Can this scope manage something filed under that service?
const manages = (scope, service) => scope.admin || Boolean(scope.managedServices?.has(service))

module.exports = { managerScope, manages }
