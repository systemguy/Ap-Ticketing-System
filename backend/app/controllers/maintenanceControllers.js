// Sprint 5: Preventive Maintenance Scheduler (see helpers/maintenance.js for how tasks are filed).
//
//   GET    /maintenance                  schedules you can see, with upcoming dates and recent runs
//   POST   /maintenance                  add one
//   PATCH  /maintenance/:scheduleId      change one, or pause/resume it with { paused }
//   DELETE /maintenance/:scheduleId      delete it (soft; tickets it filed stay)
//   POST   /maintenance/:scheduleId/restore
// Admins manage every schedule; team leads manage the ones for their teams' services.
// Auditors can read them all.
//
// Body fields: title, description, service, location, assetId (optional), every, unit
// ('days' | 'months' | 'years'), startDate (YYYY-MM-DD), severity (1-4), safetyCritical.
const express = require('express')
const { isValidObjectId } = require('mongoose')
const MaintenanceSchedule = require('../models/maintenanceSchedule')
const { UNITS } = require('../models/maintenanceSchedule')
const Asset = require('../models/asset')
const Service = require('../models/services')
const Ticket = require('../models/tickets')
const authMiddleware = require('../middleware/authMiddleWare')
const { NOT_DELETED } = require('../helpers/softDelete')
const { isValidSeverity } = require('../helpers/tickets')
const { managerScope, manages } = require('../helpers/managers')
const { centralDate, isDateKey } = require('../helpers/time')
const { occurrenceDate, upcomingDates, DUE_HOUR } = require('../helpers/maintenance')
const { TARGETS } = require('../helpers/metrics')

const router = express.Router()
router.use(authMiddleware)

router.param('scheduleId', (req, res, next, id) =>
	isValidObjectId(id) ? next() : res.status(404).send({error: 'Schedule not found'}))

const fail = (res, err, what) => {
	console.log(err)
	return res.status(500).send({error: `Failed to ${what}`})
}
const validationError = (err) => err.name === 'ValidationError'
	? Object.values(err.errors).map((e) => e.message) : null

// The first repetition on or after today, so a start date in the past doesn't file a backlog
function firstFrom(startDate, every, unit, today = centralDate(new Date())){
	let n = 0
	while(occurrenceDate(startDate, every, unit, n) < today) n++
	return {occurrence: n, nextDue: occurrenceDate(startDate, every, unit, n)}
}

// Was a run finished in time? Done within the resolve target for its severity (the same targets
// as the Performance page: Critical 4 h, High 24 h, Moderate 3 days, Low 7 days), counted from
// when it was filed.
function runResult(t){
	const limit = TARGETS.incidents[t.severity]?.resolve
	const deadline = limit ? new Date(new Date(t.createdAt).getTime() + limit * 60000) : null
	const done = t.resolvedAt ?? t.closedAt ?? null
	return {
		_id: t._id,
		due: t.scheduleDue,
		status: t.status,
		createdAt: t.createdAt,
		resolvedAt: done,
		deadline,
		onTime: done ? (deadline ? new Date(done) <= deadline : true) : (deadline && new Date() > deadline ? false : null),
		assignedTo: t.assignedTo?.name ?? null,
	}
}

async function fieldsFrom(body, partial){
	const f = {}
	for(const key of ['title', 'description', 'location']){
		if(body[key] === undefined) continue
		if(typeof body[key] !== 'string' || !body[key].trim()) return {error: `${key[0].toUpperCase()}${key.slice(1)} is required`}
		f[key] = body[key].trim()
	}
	if(body.assetId !== undefined){
		if(body.assetId === null || body.assetId === ''){
			f.assetId = null
		}else{
			const asset = isValidObjectId(body.assetId) ? await Asset.findOne({_id: body.assetId, ...NOT_DELETED}) : null
			if(!asset) return {error: 'Pick equipment that is still in service'}
			f.assetId = asset._id
			// Equipment fills in its own location and service unless they were given
			if(f.location === undefined) f.location = asset.location
			if(body.service === undefined) f.service = asset.service
		}
	}
	if(body.service !== undefined){
		if(typeof body.service !== 'string' || !await Service.exists({name: body.service, ...NOT_DELETED})) return {error: 'Pick a service that is still offered'}
		f.service = body.service
	}
	if(body.every !== undefined){
		const every = Number(body.every)
		if(!Number.isInteger(every) || every < 1 || every > 3650) return {error: 'Repeat every must be a whole number from 1 to 3650'}
		f.every = every
	}
	if(body.unit !== undefined){
		if(!UNITS.includes(body.unit)) return {error: 'Repeat unit must be days, months or years'}
		f.unit = body.unit
	}
	if(body.startDate !== undefined){
		if(!isDateKey(body.startDate)) return {error: 'First due date must be a date like 2027-01-15'}
		f.startDate = body.startDate
	}
	if(body.severity !== undefined){
		if(!isValidSeverity(body.severity)) return {error: 'Severity must be from 1 (Low) to 4 (Critical)'}
		f.severity = Number(body.severity)
	}
	if(body.safetyCritical !== undefined) f.safetyCritical = Boolean(body.safetyCritical)
	if(body.paused !== undefined) f.paused = Boolean(body.paused)
	if(!partial){
		for(const key of ['title', 'description', 'service', 'location', 'every', 'unit', 'startDate', 'severity']){
			if(f[key] === undefined || f[key] === null) return {error: `${key} is required`}
		}
	}
	return {f}
}

async function toClient(s, scope){
	const recent = await Ticket.find({scheduleId: s._id}).select('scheduleDue status severity createdAt resolvedAt closedAt assignedTo')
		.populate('assignedTo', 'name').sort({createdAt: -1}).limit(6).lean()
	return {
		_id: s._id,
		title: s.title,
		description: s.description,
		service: s.service,
		location: s.location,
		asset: s.assetId ? {_id: s.assetId._id, name: s.assetId.name, code: s.assetId.code, active: s.assetId.active !== false} : null,
		every: s.every,
		unit: s.unit,
		startDate: s.startDate,
		nextDue: s.nextDue,
		upcoming: s.active === false || s.paused ? [] : upcomingDates(s, 3),
		severity: s.severity,
		safetyCritical: Boolean(s.safetyCritical),
		paused: Boolean(s.paused),
		active: s.active !== false,
		createdBy: s.createdBy?.name ?? null,
		lastRunAt: s.lastRunAt ?? null,
		runs: recent.map(runResult),
		canManage: manages(scope, s.service),
	}
}

router.get('/', async (req, res) => {
	try{
		const scope = await managerScope(req)
		if(!scope.canManage && !scope.auditor){
			return res.status(403).send({error: 'Only admins and team leads can see preventive maintenance'})
		}
		const showDeleted = ['1', 'true'].includes(String(req.query.includeDeleted))
		const filter = showDeleted ? {} : {...NOT_DELETED}
		if(!scope.admin && !scope.auditor) filter.service = {$in: [...scope.managedServices]}
		const schedules = await MaintenanceSchedule.find(filter)
			.populate('assetId', 'name code active').populate('createdBy', 'name').sort({nextDue: 1, title: 1}).lean()
		return res.send({
			dueHour: DUE_HOUR,
			canManage: scope.canManage,
			manageableServices: scope.admin ? null : [...scope.managedServices],
			schedules: await Promise.all(schedules.map((s) => toClient(s, scope))),
		})
	}catch(err){
		return fail(res, err, 'load the maintenance schedules')
	}
})

router.post('/', async (req, res) => {
	try{
		const scope = await managerScope(req)
		const {f, error} = await fieldsFrom(req.body ?? {}, false)
		if(error) return res.status(400).send({error})
		if(!manages(scope, f.service)){
			return res.status(403).send({error: scope.canManage
				? `You can only schedule work for your teams' services. ${f.service} belongs to another team.`
				: 'Only admins and team leads can schedule preventive maintenance'})
		}
		const schedule = await MaintenanceSchedule.create({...f, ...firstFrom(f.startDate, f.every, f.unit), createdBy: req.accountId})
		const full = await MaintenanceSchedule.findById(schedule._id).populate('assetId', 'name code active').populate('createdBy', 'name').lean()
		return res.status(201).send({schedule: await toClient(full, scope), message: `Scheduled. The first one is due ${full.nextDue}.`})
	}catch(err){
		const list = validationError(err)
		if(list) return res.status(400).send({error: list})
		return fail(res, err, 'add the schedule')
	}
})

router.patch('/:scheduleId', async (req, res) => {
	try{
		const scope = await managerScope(req)
		const schedule = await MaintenanceSchedule.findOne({_id: req.params.scheduleId, ...NOT_DELETED})
		if(!schedule) return res.status(404).send({error: 'Schedule not found'})
		if(!manages(scope, schedule.service)) return res.status(403).send({error: 'Only admins and the team lead for its service can change this schedule'})
		const {f, error} = await fieldsFrom(req.body ?? {}, true)
		if(error) return res.status(400).send({error})
		if(f.service && !manages(scope, f.service)) return res.status(403).send({error: `You can't move this schedule to ${f.service}, which belongs to another team`})
		const timing = ['every', 'unit', 'startDate'].some((k) => k in f && String(f[k]) !== String(schedule[k]))
		Object.assign(schedule, f)
		// A new repeat pattern starts counting again from today
		if(timing || (f.paused === false && schedule.nextDue < centralDate(new Date()))){
			Object.assign(schedule, firstFrom(schedule.startDate, schedule.every, schedule.unit))
		}
		await schedule.save()
		const full = await MaintenanceSchedule.findById(schedule._id).populate('assetId', 'name code active').populate('createdBy', 'name').lean()
		const message = 'paused' in f && Object.keys(f).length === 1
			? (f.paused ? 'Paused. Nothing will be filed until you resume it.' : `Resumed. Next due ${full.nextDue}.`)
			: `Saved. Next due ${full.nextDue}.`
		return res.send({schedule: await toClient(full, scope), message})
	}catch(err){
		const list = validationError(err)
		if(list) return res.status(400).send({error: list})
		return fail(res, err, 'save the schedule')
	}
})

router.delete('/:scheduleId', async (req, res) => {
	try{
		const scope = await managerScope(req)
		const schedule = await MaintenanceSchedule.findOne({_id: req.params.scheduleId, ...NOT_DELETED})
		if(!schedule) return res.status(404).send({error: 'Schedule not found'})
		if(!manages(scope, schedule.service)) return res.status(403).send({error: 'Only admins and the team lead for its service can delete this schedule'})
		await MaintenanceSchedule.updateOne({_id: schedule._id}, MaintenanceSchedule.deletionUpdate(req.accountId, true))
		return res.send({message: `"${schedule.title}" deleted. Incidents it already filed stay.`})
	}catch(err){
		return fail(res, err, 'delete the schedule')
	}
})

router.post('/:scheduleId/restore', async (req, res) => {
	try{
		const scope = await managerScope(req)
		const schedule = await MaintenanceSchedule.findOne({_id: req.params.scheduleId, active: false})
		if(!schedule) return res.status(404).send({error: 'Deleted schedule not found'})
		if(!manages(scope, schedule.service)) return res.status(403).send({error: 'Only admins and the team lead for its service can restore this schedule'})
		const next = firstFrom(schedule.startDate, schedule.every, schedule.unit)
		await MaintenanceSchedule.updateOne({_id: schedule._id}, {...MaintenanceSchedule.deletionUpdate(req.accountId, false), $set: {active: true, ...next}})
		return res.send({message: `"${schedule.title}" restored. Next due ${next.nextDue}.`})
	}catch(err){
		return fail(res, err, 'restore the schedule')
	}
})

module.exports = app => app.use('/maintenance', router)
module.exports.firstFrom = firstFrom
module.exports.runResult = runResult
