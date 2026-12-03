// Creating an incident, shared by the report form (POST /tickets/create) and the preventive
// maintenance scheduler, so both follow the same rules: the service must still be offered, the
// incident goes to whoever is on call (primary, then secondary, max 3 open each), and they're notified.
const Ticket = require('../models/tickets')
const Service = require('../models/services')
const Team = require('../models/team')
const { ticketTeam, isValidSeverity } = require('./tickets')
const { onCallAssignee, withTeamLock, MAX_ACTIVE } = require('./shifts')
const { notifyAssigned } = require('./notify')
const { NOT_DELETED } = require('./softDelete')

// Why nobody can take an incident right now, in words a team lead can act on
const NO_RESPONDER = {
	'no-schedule': (team) => `${team} has no on-call schedule yet`,
	'schedule-ended': (team) => `${team}'s on-call schedule has ended`,
	'not-covered': (team) => `Nobody is on call for ${team} right now`,
	'responder-inactive': (team) => `The person on call for ${team} has a deactivated account`,
	'at-capacity': (team) => `Everyone on call for ${team} already has ${MAX_ACTIVE} open incidents`,
}

// Timeline note when the secondary got it because the primary was full
const viaSecondary = (result) => result.role === 'secondary'
	? `secondary on call (${result.loads.find(l => l.role === 'primary')?.name ?? 'the primary'} already has ${MAX_ACTIVE} open incidents)`
	: undefined

// A problem the caller should show as-is (400)
class IncidentError extends Error {}

// Throws IncidentError if the service can't take new incidents
async function checkService(name) {
	const service = typeof name === 'string' && await Service.findOne({ name })
	if (!service) throw new IncidentError('invalid service')
	if (service.active === false || (service.teamId && !await Team.exists({ name: service.teamId, ...NOT_DELETED }))) {
		throw new IncidentError(`"${name}" is no longer offered. Pick another service.`)
	}
	return service
}

// fields: { title, description, service, severity, unit, userComment?, type?, photo?, scheduleId?, assetId? }
// reporterId: who it's filed for (the resident, or the admin who set up a maintenance task)
// createdEvent: extra fields for the first timeline entry (e.g. a comment saying it was scheduled)
// Returns { ticket, assignee, team, reason }
async function createIncident(reporterId, fields, { createdEvent = {} } = {}) {
	await checkService(fields.service)
	if (!isValidSeverity(fields.severity)) throw new IncidentError('invalid severity')
	const createdAt = new Date()
	const events = [{ type: 'created', actor: reporterId, createdAt, ...createdEvent }]
	const team = await ticketTeam({ service: fields.service })
	let assignee = null
	let reason = null
	const save = () => {
		events.push(assignee
			? { type: 'auto_assigned', to: assignee.name, comment: reason, createdAt }
			: { type: 'auto_assigned', comment: reason, createdAt })
		return Ticket.create({
			userPosted: reporterId,
			title: fields.title,
			description: fields.description,
			service: fields.service,
			unit: fields.unit,
			severity: fields.severity,
			type: fields.type || fields.service,
			userComment: fields.userComment,
			photo: fields.photo || undefined,
			scheduleId: fields.scheduleId,
			assetId: fields.assetId,
			status: 'Open',
			createdAt,
			resolved: false,
			events,
			assignedTo: assignee?._id,
		})
	}
	let ticket
	if (!team) {
		reason = `No team owns ${fields.service} yet`
		ticket = await save()
	} else {
		// Picking the person and saving happen under the team's lock (see withTeamLock)
		ticket = await withTeamLock(team._id, async () => {
			const result = await onCallAssignee(team._id, createdAt)
			if (result.responder) {
				assignee = result.responder
				reason = viaSecondary(result)
			} else reason = NO_RESPONDER[result.reason](team.name)
			return save()
		})
	}
	if (assignee) await notifyAssigned(ticket, assignee._id, { how: 'on-call' })
	return { ticket, assignee, team, reason }
}

module.exports = { createIncident, checkService, IncidentError, NO_RESPONDER, viaSecondary }
