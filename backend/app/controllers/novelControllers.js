// Admin routes for the Sprint 5 novel features (admins only):
//   /admin/maintenance  recurring maintenance tasks (list, create, edit, delete, restore, run now)
//   /admin/assets       equipment with QR codes (list, create, edit, retire, restore)
//   /admin/quality      closure confirmation results: reopen rate and average rating per technician
// Deleting is a soft delete, like everything else (helpers/softDelete.js).
const express = require('express')
const crypto = require('crypto')
const { isValidObjectId } = require('mongoose')
const User = require('../models/user')
const Ticket = require('../models/tickets')
const Asset = require('../models/asset')
const MaintenanceSchedule = require('../models/maintenanceSchedule')
const authMiddleware = require('../middleware/authMiddleWare')
const { checkService, IncidentError } = require('../helpers/incidents')
const { dueOn, runMaintenance } = require('../helpers/housekeeping')
const { ACTIVE_STATUSES } = require('../helpers/tickets')
const { NOT_DELETED } = require('../helpers/softDelete')
const { centralDate } = require('../helpers/time')

const router = express.Router()
router.use(authMiddleware)
router.use(async (req, res, next) => {
	const me = await User.findById(req.accountId).select('role active')
	if(me?.role !== 'admin' || me.active === false){
		return res.status(403).send({error: 'Only administrators can do this'})
	}
	req.adminId = me._id
	return next()
})
router.param('id', (req, res, next, id) => (isValidObjectId(id) ? next() : res.status(404).send({error: 'Not found'})))

const fail = (res, err, what) => {
	if(err instanceof IncidentError) return res.status(400).send({error: err.message})
	console.log(err)
	return res.status(500).send({error: `Failed to ${what}`})
}
const text = (v, max = 120) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const DAY = /^\d{4}-\d{2}-\d{2}$/

// ---------- Maintenance schedules ----------

// The fields an admin sends for a task; returns { set } or { error }
async function taskFields(body, creating) {
	const set = {}
	if(creating || body.title !== undefined){
		set.title = text(body.title)
		if(!set.title) return {error: 'Give the task a title, e.g. "Replace HVAC filters"'}
	}
	if(creating || body.service !== undefined){
		await checkService(body.service)
		set.service = body.service
	}
	if(creating || body.everyDays !== undefined){
		const n = Number(body.everyDays)
		if(!Number.isInteger(n) || n < 1 || n > 730) return {error: 'Repeat every 1 to 730 days'}
		set.everyDays = n
	}
	if(creating || body.firstDue !== undefined){
		if(!DAY.test(String(body.firstDue ?? ''))) return {error: 'Pick the first due date (YYYY-MM-DD)'}
		set.nextDue = dueOn(body.firstDue)
	}
	if(body.safetyCritical !== undefined) set.safetyCritical = Boolean(body.safetyCritical)
	if(body.severity !== undefined){
		const n = Number(body.severity)
		if(!Number.isInteger(n) || n < 1 || n > 4) return {error: 'Severity is 1 (Low) to 4 (Critical)'}
		set.severity = n
	}
	if(body.location !== undefined) set.location = text(body.location) || 'Building'
	if(body.assetId !== undefined){
		if(body.assetId === null || body.assetId === '') set.assetId = null
		else{
			const asset = isValidObjectId(body.assetId) ? await Asset.findOne({_id: body.assetId, ...NOT_DELETED}) : null
			if(!asset) return {error: 'That asset doesn\'t exist'}
			set.assetId = asset._id
		}
	}
	return {set}
}

router.get('/maintenance', async (req, res) => {
	try{
		const tasks = await MaintenanceSchedule.find().sort({active: -1, nextDue: 1})
			.populate('lastTicket', 'status title').populate('assetId', 'name code').populate('deletedBy', 'name').lean()
		return res.send({tasks: tasks.map((t) => ({...t, nextDueDay: centralDate(t.nextDue), active: t.active !== false}))})
	}catch(err){
		return fail(res, err, 'load maintenance tasks')
	}
})

router.post('/maintenance', async (req, res) => {
	try{
		const {set, error} = await taskFields(req.body ?? {}, true)
		if(error) return res.status(400).send({error})
		const task = await MaintenanceSchedule.create({...set, createdBy: req.adminId})
		return res.status(201).send({task})
	}catch(err){
		return fail(res, err, 'create the task')
	}
})

router.patch('/maintenance/:id', async (req, res) => {
	try{
		const {set, error} = await taskFields(req.body ?? {}, false)
		if(error) return res.status(400).send({error})
		const task = await MaintenanceSchedule.findOneAndUpdate({_id: req.params.id, ...NOT_DELETED}, {$set: set}, {returnDocument: 'after'})
		if(!task) return res.status(404).send({error: 'Task not found'})
		return res.send({task})
	}catch(err){
		return fail(res, err, 'update the task')
	}
})

router.delete('/maintenance/:id', async (req, res) => {
	try{
		const task = await MaintenanceSchedule.findOneAndUpdate({_id: req.params.id, ...NOT_DELETED}, MaintenanceSchedule.deletionUpdate(req.adminId, true), {returnDocument: 'after'})
		if(!task) return res.status(404).send({error: 'Task not found'})
		return res.send({task})
	}catch(err){
		return fail(res, err, 'delete the task')
	}
})

router.post('/maintenance/:id/restore', async (req, res) => {
	try{
		const task = await MaintenanceSchedule.findOneAndUpdate({_id: req.params.id, active: false}, MaintenanceSchedule.deletionUpdate(req.adminId, false), {returnDocument: 'after'})
		if(!task) return res.status(404).send({error: 'No deleted task with that id'})
		return res.send({task})
	}catch(err){
		return fail(res, err, 'restore the task')
	}
})

// File it now instead of waiting for its due date (the next date moves on from today)
router.post('/maintenance/:id/run', async (req, res) => {
	try{
		const now = new Date()
		const task = await MaintenanceSchedule.findOneAndUpdate({_id: req.params.id, ...NOT_DELETED}, {$set: {nextDue: now}}, {returnDocument: 'after'})
		if(!task) return res.status(404).send({error: 'Task not found'})
		await runMaintenance(now)
		const after = await MaintenanceSchedule.findById(task._id).populate('lastTicket', 'status title assignedTo')
		if(after.lastError && (!after.lastTicket || after.lastRunAt < now)) return res.status(400).send({error: after.lastError})
		return res.send({task: after, ticket: after.lastTicket})
	}catch(err){
		return fail(res, err, 'run the task')
	}
})

// ---------- Assets ----------

const newCode = () => crypto.randomBytes(5).toString('base64').replace(/[^A-Z0-9]/gi, '').toUpperCase().slice(0, 8).padEnd(8, 'X')

router.get('/assets', async (req, res) => {
	try{
		const [assets, counts] = await Promise.all([
			Asset.find().sort({active: -1, name: 1}).populate('deletedBy', 'name').lean(),
			Ticket.aggregate([{$match: {assetId: {$ne: null}}}, {$group: {_id: '$assetId', total: {$sum: 1}, open: {$sum: {$cond: [{$in: ['$status', ACTIVE_STATUSES]}, 1, 0]}}}}]),
		])
		const by = new Map(counts.map((c) => [String(c._id), c]))
		return res.send({assets: assets.map((a) => ({...a, active: a.active !== false, incidents: by.get(String(a._id))?.total ?? 0, openIncidents: by.get(String(a._id))?.open ?? 0}))})
	}catch(err){
		return fail(res, err, 'load assets')
	}
})

router.post('/assets', async (req, res) => {
	try{
		const name = text(req.body?.name)
		const location = text(req.body?.location)
		if(!name || !location) return res.status(400).send({error: 'An asset needs a name and a location'})
		await checkService(req.body?.service)
		let code = newCode()
		while(await Asset.exists({code})) code = newCode()
		const asset = await Asset.create({name, location, service: req.body.service, notes: text(req.body?.notes, 500), code, createdBy: req.adminId})
		return res.status(201).send({asset})
	}catch(err){
		return fail(res, err, 'create the asset')
	}
})

router.patch('/assets/:id', async (req, res) => {
	try{
		const set = {}
		if(req.body?.name !== undefined) set.name = text(req.body.name)
		if(req.body?.location !== undefined) set.location = text(req.body.location)
		if(req.body?.notes !== undefined) set.notes = text(req.body.notes, 500)
		if(req.body?.service !== undefined){ await checkService(req.body.service); set.service = req.body.service }
		if(set.name === '' || set.location === '') return res.status(400).send({error: 'An asset needs a name and a location'})
		const asset = await Asset.findOneAndUpdate({_id: req.params.id, ...NOT_DELETED}, {$set: set}, {returnDocument: 'after'})
		if(!asset) return res.status(404).send({error: 'Asset not found'})
		return res.send({asset})
	}catch(err){
		return fail(res, err, 'update the asset')
	}
})

// Retire an asset: its QR code stops working for new reports, its history stays.
// Refused while it has open incidents (same rule as deleting a service).
router.delete('/assets/:id', async (req, res) => {
	try{
		const asset = await Asset.findOne({_id: req.params.id, ...NOT_DELETED})
		if(!asset) return res.status(404).send({error: 'Asset not found'})
		const open = await Ticket.countDocuments({assetId: asset._id, status: {$in: ACTIVE_STATUSES}, ...NOT_DELETED})
		if(open) return res.status(409).send({error: `${asset.name} has ${open} open incident${open === 1 ? '' : 's'}. Resolve or close them first.`})
		const updated = await Asset.findByIdAndUpdate(asset._id, Asset.deletionUpdate(req.adminId, true), {returnDocument: 'after'})
		return res.send({asset: updated})
	}catch(err){
		return fail(res, err, 'retire the asset')
	}
})

router.post('/assets/:id/restore', async (req, res) => {
	try{
		const asset = await Asset.findOneAndUpdate({_id: req.params.id, active: false}, Asset.deletionUpdate(req.adminId, false), {returnDocument: 'after'})
		if(!asset) return res.status(404).send({error: 'No retired asset with that id'})
		return res.send({asset})
	}catch(err){
		return fail(res, err, 'restore the asset')
	}
})

// ---------- Quality (closure confirmation results) ----------

// Per technician: incidents they resolved, how many residents reopened, and the average rating.
// "Technician" is who resolved it (the Resolved status change), counted once per incident.
router.get('/quality', async (req, res) => {
	try{
		const rows = await Ticket.aggregate([
			{$match: {'events.type': 'status_change', 'events.to': 'Resolved'}},
			{$project: {rating: 1, reopenCount: {$ifNull: ['$reopenCount', 0]}, confirmed: {$cond: ['$confirmedAt', 1, 0]},
				resolver: {$getField: {field: 'actor', input: {$last: {$filter: {input: '$events', cond: {$and: [{$eq: ['$$this.type', 'status_change']}, {$eq: ['$$this.to', 'Resolved']}]}}}}}}}},
			{$group: {_id: '$resolver', resolved: {$sum: 1}, reopened: {$sum: {$cond: [{$gt: ['$reopenCount', 0]}, 1, 0]}}, confirmed: {$sum: '$confirmed'}, avgRating: {$avg: '$rating'}, ratings: {$sum: {$cond: ['$rating', 1, 0]}}}},
			{$lookup: {from: 'users', localField: '_id', foreignField: '_id', as: 'u'}},
			{$project: {name: {$ifNull: [{$first: '$u.name'}, 'Unknown']}, team: {$first: '$u.team'}, resolved: 1, reopened: 1, confirmed: 1, ratings: 1, avgRating: {$round: ['$avgRating', 2]}}},
			{$sort: {resolved: -1, name: 1}},
		])
		const total = rows.reduce((a, r) => ({resolved: a.resolved + r.resolved, reopened: a.reopened + r.reopened}), {resolved: 0, reopened: 0})
		return res.send({technicians: rows, reopenRate: total.resolved ? Math.round((total.reopened / total.resolved) * 1000) / 10 : null})
	}catch(err){
		return fail(res, err, 'load quality numbers')
	}
})

module.exports = app => app.use('/admin', router)
