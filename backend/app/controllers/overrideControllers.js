// Administrator and team lead overrides (Sprint 5).
//
//   POST /tickets/:ticketId/override
//   Body: { reason, status?, assignTo? }
//     reason    required. Any text, but not empty (we don't judge the reason, we record it).
//     status    any status, even a move the normal rules forbid (e.g. Open -> Closed).
//     assignTo  a user id to give the incident to, or null to unassign it. Anyone who can work
//               the incident: a member of its team, the team's lead, or an admin. The on-call
//               rotation and the 3-incident limit don't apply to an override.
//   Send status, assignTo or both.
//
// Admins can override any incident. A team lead can override incidents of the teams they lead.
// Everyone else keeps the normal rules (PUT /tickets/update and PUT /tickets/:id/assign).
// Each change is written to the timeline as an "override" event with who, when, from, to and
// the reason, so analytics can tell overrides apart from normal work.
const express = require('express')
const { isValidObjectId } = require('mongoose')
const Ticket = require('../models/tickets')
const User = require('../models/user')
const authMiddleware = require('../middleware/authMiddleWare')
const { STATUS_DATES, ticketTeam } = require('../helpers/tickets')
const { withTeamLock } = require('../helpers/shifts')
const { notifyAssigned, notifyReporter } = require('../helpers/notify')

const STATUSES = ['Open', 'Acknowledged', 'Investigating', 'Resolved', 'Closed']
const REASON_MAX = 500

const router = express.Router()
router.use(authMiddleware)
router.param('ticketId', (req, res, next, id) =>
	isValidObjectId(id) ? next() : res.status(404).send({error: 'Ticket not found'}))

// Can this person override this incident? Admins: any. Leads: their teams' incidents.
async function overrideAccess(accountId, ticket) {
	const [me, team] = await Promise.all([User.findById(accountId).select('name role active'), ticketTeam(ticket)])
	const admin = me?.role === 'admin' && me.active !== false
	const lead = Boolean(team?.lead) && String(team.lead) === String(accountId) && team.active !== false
	return { me, team, admin, lead, allowed: admin || lead }
}

// People an incident can be given to by an override: active members of its team, its lead, and admins
async function canWork(person, team) {
	if (!person || person.active === false || person.role === 'auditor') return false
	if (person.role === 'admin') return true
	if (!team) return false
	return person.team === team.name || String(team.lead) === String(person._id)
}

async function assignableTo(team) {
	const people = await User.find({
		active: {$ne: false},
		$or: [{role: 'admin'}, ...(team ? [{team: team.name}, {_id: team.lead}] : [])],
	}).select('name role team').sort({name: 1})
	return people.filter((p) => p.role !== 'auditor').map((p) => ({_id: p._id, name: p.name, team: p.team && p.team !== 'user' ? p.team : null, admin: p.role === 'admin'}))
}

router.post('/:ticketId/override', async (req, res) => {
	try{
		const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : ''
		if(!reason){
			return res.status(400).send({error: 'Every override needs a reason'})
		}
		if(reason.length > REASON_MAX){
			return res.status(400).send({error: `Keep the reason under ${REASON_MAX} characters`})
		}
		const hasStatus = req.body?.status !== undefined
		const hasAssign = Object.prototype.hasOwnProperty.call(req.body ?? {}, 'assignTo')
		if(!hasStatus && !hasAssign){
			return res.status(400).send({error: 'Send a status, someone to assign it to (assignTo), or both'})
		}
		if(hasStatus && !STATUSES.includes(req.body.status)){
			return res.status(400).send({error: `Status must be one of ${STATUSES.join(', ')}`})
		}

		const ticket = await Ticket.findById(req.params.ticketId).populate('assignedTo', 'name')
		if(!ticket || ticket.active === false){
			return res.status(404).send({error: 'Ticket not found'})
		}
		const {me, team, allowed} = await overrideAccess(req.accountId, ticket)
		if(!allowed){
			return res.status(403).send({error: team
				? `Only an admin or ${team.name}'s team lead can override this incident`
				: 'Only an admin can override this incident'})
		}

		const from = ticket.status
		const to = hasStatus ? req.body.status : from
		const previous = ticket.assignedTo ? {_id: ticket.assignedTo._id, name: ticket.assignedTo.name} : null
		let target = previous
		if(hasAssign){
			const id = req.body.assignTo
			if(id === null){
				target = null
			}else{
				const person = isValidObjectId(id) ? await User.findById(id).select('name role team active') : null
				if(!person){
					return res.status(400).send({error: 'Choose someone to assign it to'})
				}
				if(!await canWork(person, team)){
					return res.status(400).send({error: person.active === false
						? `${person.name}'s account is deleted`
						: `${person.name} can't work this incident. Pick someone on ${team?.name ?? 'its team'}, its lead, or an admin.`})
				}
				target = {_id: person._id, name: person.name}
			}
		}
		const statusChanged = to !== from
		const assigneeChanged = String(target?._id ?? '') !== String(previous?._id ?? '')
		if(!statusChanged && !assigneeChanged){
			return res.status(400).send({error: 'That would change nothing: the incident is already like that'})
		}

		const now = new Date()
		const set = {}
		const unset = {}
		const events = []
		if(statusChanged){
			set.status = to
			if(STATUS_DATES[to]) set[STATUS_DATES[to]] = now
			set.resolved = to === 'Resolved' || to === 'Closed'
			events.push({type: 'override', actor: req.accountId, fields: ['status'], from, to, comment: reason, createdAt: now})
		}
		if(assigneeChanged){
			if(target) set.assignedTo = target._id
			else unset.assignedTo = 1
			events.push({type: 'override', actor: req.accountId, fields: ['assignee'], from: previous?.name, to: target?.name, comment: reason, createdAt: now})
		}
		// Only Open incidents escalate. Moving to Open (or giving an Open incident to someone new)
		// starts its escalation policy again; anything else stops it.
		if(to === 'Open' && (statusChanged || assigneeChanged)){
			set.escalationLevel = 0
			set.escalationClockAt = now
		}
		unset.escalationExhaustedAt = 1

		// Save only if nobody changed the status or assignee in the meantime. Under the team's
		// lock, like every other assignment, so the on-call loads stay consistent.
		const save = () => Ticket.findOneAndUpdate(
			{_id: ticket._id, status: from, assignedTo: previous?._id ?? null},
			{...(Object.keys(set).length ? {$set: set} : {}), $unset: unset, $push: {events: {$each: events}}},
			{returnDocument: 'after'})
		const updated = team ? await withTeamLock(team._id, save) : await save()
		if(!updated){
			return res.status(409).send({error: 'Someone else just changed this incident. Reload and try again.'})
		}

		if(assigneeChanged && target && String(target._id) !== String(req.accountId)){
			await notifyAssigned(updated, target._id, {how: 'lead', by: me.name})
		}
		if(statusChanged && (to === 'Acknowledged' || to === 'Resolved') && String(updated.userPosted) !== String(req.accountId)){
			await notifyReporter(updated, updated.userPosted, to === 'Acknowledged' ? 'acknowledged' : 'resolved', me.name)
		}
		const said = [statusChanged && `status ${from} → ${to}`, assigneeChanged && (target ? `assigned to ${target.name}` : 'unassigned')].filter(Boolean).join(', ')
		return res.send({ticket: updated, message: `Override saved: ${said}`})
	}catch(err){
		console.log(err)
		return res.status(500).send({error: 'Failed to save the override'})
	}
})

// What the override dialog needs: whether this user may override, the statuses and the people
router.get('/:ticketId/override', async (req, res) => {
	try{
		const ticket = await Ticket.findById(req.params.ticketId).select('status assignedTo service active')
		if(!ticket || ticket.active === false){
			return res.status(404).send({error: 'Ticket not found'})
		}
		const {team, allowed} = await overrideAccess(req.accountId, ticket)
		if(!allowed){
			return res.send({canOverride: false})
		}
		return res.send({
			canOverride: true,
			statuses: STATUSES.filter((s) => s !== ticket.status),
			people: await assignableTo(team),
			current: {status: ticket.status, assignedTo: ticket.assignedTo ?? null},
		})
	}catch(err){
		console.log(err)
		return res.status(500).send({error: 'Failed to load override options'})
	}
})

module.exports = app => app.use('/tickets', router)
module.exports.OVERRIDE_STATUSES = STATUSES
