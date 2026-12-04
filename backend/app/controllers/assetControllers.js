// Sprint 5: QR codes for assets.
//
// Every washer, elevator, gate or HVAC unit gets a QR code that links to /scan/<code> on the
// website. Scanning it (after logging in) opens "Report an issue" with the asset, its service and
// its location filled in. Each asset also has a page with its full repair history, so managers can
// decide whether to repair or replace it.
//
//   GET    /assets                     every asset (staff, admins, auditors); ?includeRetired=1
//   GET    /assets/scan/:code          what a scan opens (any logged-in user). 404 unknown, 410 retired
//   GET    /assets/:assetId            the asset and its repair history (any logged-in user)
//   POST   /assets                     add one { name, kind, service, location, notes?, installedOn? }
//   PATCH  /assets/:assetId            change those fields
//   DELETE /assets/:assetId            retire it (its code stops opening new reports)
//   POST   /assets/:assetId/restore    bring it back
// Adding, changing and retiring is for admins, and team leads for their teams' services.
const express = require('express')
const { isValidObjectId } = require('mongoose')
const Asset = require('../models/asset')
const { ASSET_KINDS, isAssetCode } = require('../helpers/assetCodes')
const Ticket = require('../models/tickets')
const Service = require('../models/services')
const MaintenanceSchedule = require('../models/maintenanceSchedule')
const authMiddleware = require('../middleware/authMiddleWare')
const { NOT_DELETED } = require('../helpers/softDelete')
const { ACTIVE_STATUSES } = require('../helpers/tickets')
const { managerScope, manages } = require('../helpers/managers')
const { isDateKey } = require('../helpers/time')

const router = express.Router()
router.use(authMiddleware)

router.param('assetId', (req, res, next, id) =>
	isValidObjectId(id) ? next() : res.status(404).send({error: 'Asset not found'}))

const fail = (res, err, what) => {
	console.log(err)
	return res.status(500).send({error: `Failed to ${what}`})
}
const validationError = (err) => err.name === 'ValidationError'
	? Object.values(err.errors).map((e) => e.message) : null

const summary = (a) => ({
	_id: a._id, code: a.code, name: a.name, kind: a.kind, service: a.service, location: a.location,
	notes: a.notes ?? '', installedOn: a.installedOn ?? null, active: a.active !== false,
	retiredAt: a.active === false ? a.deletedAt ?? null : undefined,
})

// Reads and checks the editable fields. Returns { fields } or { error }.
async function fieldsFrom(body, partial){
	const fields = {}
	for(const key of ['name', 'location', 'notes']){
		if(body[key] === undefined) continue
		if(typeof body[key] !== 'string') return {error: `${key} must be text`}
		fields[key] = body[key].trim()
	}
	if(body.kind !== undefined){
		if(!ASSET_KINDS.includes(body.kind)) return {error: `Kind must be one of: ${ASSET_KINDS.join(', ')}`}
		fields.kind = body.kind
	}
	if(body.installedOn !== undefined){
		if(body.installedOn !== null && body.installedOn !== '' && !isDateKey(body.installedOn)) return {error: 'Installed on must be a date like 2024-05-01'}
		fields.installedOn = body.installedOn || undefined
	}
	if(body.service !== undefined){
		if(typeof body.service !== 'string' || !await Service.exists({name: body.service, ...NOT_DELETED})){
			return {error: 'Pick a service that is still offered'}
		}
		fields.service = body.service
	}
	if(!partial){
		for(const key of ['name', 'service', 'location']){
			if(!fields[key]) return {error: `${key[0].toUpperCase()}${key.slice(1)} is required`}
		}
	}
	return {fields}
}

// Every asset with how many incidents it has had (all time, and still open)
router.get('/', async (req, res) => {
	try{
		const scope = await managerScope(req)
		if(!scope.admin && !scope.auditor && !scope.staff){
			return res.status(403).send({error: 'Only staff can see the equipment list'})
		}
		const showRetired = ['1', 'true'].includes(String(req.query.includeRetired))
		const assets = await Asset.find(showRetired ? {} : NOT_DELETED).sort({location: 1, name: 1}).lean()
		const counts = await Ticket.aggregate([
			{$match: {assetId: {$in: assets.map((a) => a._id)}}},
			{$group: {_id: '$assetId', total: {$sum: 1}, open: {$sum: {$cond: [{$and: [{$in: ['$status', ACTIVE_STATUSES]}, {$ne: ['$active', false]}]}, 1, 0]}}}},
		])
		const byId = new Map(counts.map((c) => [String(c._id), c]))
		return res.send({
			kinds: ASSET_KINDS,
			canManage: scope.canManage,
			// Services this person can add assets for (all, for admins)
			manageableServices: scope.admin ? null : [...scope.managedServices],
			assets: assets.map((a) => ({
				...summary(a),
				incidents: byId.get(String(a._id))?.total ?? 0,
				openIncidents: byId.get(String(a._id))?.open ?? 0,
				canManage: manages(scope, a.service),
			})),
		})
	}catch(err){
		return fail(res, err, 'load the equipment list')
	}
})

// What scanning a code opens. Unknown codes are 404 and retired ones 410, and neither files anything.
router.get('/scan/:code', async (req, res) => {
	try{
		const code = String(req.params.code || '').toUpperCase()
		const asset = isAssetCode(code) ? await Asset.findOne({code}) : null
		if(!asset){
			return res.status(404).send({error: "This QR code doesn't match any equipment. Check that you scanned a building label, or report the problem without it."})
		}
		if(asset.active === false){
			return res.status(410).send({error: `${asset.name} (${asset.location}) has been retired, so its code no longer opens new reports. If something is wrong there, report it without the code.`, asset: summary(asset)})
		}
		const service = await Service.findOne({name: asset.service}).select('name teamId active')
		return res.send({asset: summary(asset), service: service && service.active !== false ? {name: service.name, team: service.teamId ?? null} : null})
	}catch(err){
		return fail(res, err, 'look up that code')
	}
})

// One asset and its whole repair history. Residents see the history without names.
router.get('/:assetId', async (req, res) => {
	try{
		const scope = await managerScope(req)
		const asset = await Asset.findById(req.params.assetId).populate('createdBy', 'name').lean()
		if(!asset){
			return res.status(404).send({error: 'Asset not found'})
		}
		const insider = scope.admin || scope.auditor || scope.staff
		const tickets = await Ticket.find({assetId: asset._id, ...(insider ? {} : NOT_DELETED)})
			.select('title status severity service createdAt acknowledgedAt resolvedAt closedAt reopenCount rating scheduleId userPosted assignedTo active')
			.populate('assignedTo', 'name')
			.sort({createdAt: -1})
			.lean()
		const resolveTimes = tickets
			.filter((t) => t.resolvedAt && t.resolvedAt >= t.createdAt)
			.map((t) => (new Date(t.resolvedAt) - new Date(t.createdAt)) / 60000)
		const ratings = tickets.map((t) => t.rating).filter((r) => Number.isInteger(r))
		const yearAgo = new Date(Date.now() - 365 * 86400e3)
		const live = tickets.filter((t) => t.active !== false)
		const schedules = await MaintenanceSchedule.find({assetId: asset._id, ...NOT_DELETED}).select('title every unit nextDue paused safetyCritical').lean()
		return res.send({
			asset: {...summary(asset), createdBy: insider ? asset.createdBy?.name ?? null : undefined, createdAt: asset.createdAt},
			canManage: manages(scope, asset.service),
			stats: {
				incidents: live.length,
				repairs: live.filter((t) => !t.scheduleId).length,
				preventive: live.filter((t) => t.scheduleId).length,
				lastYear: live.filter((t) => t.createdAt >= yearAgo && !t.scheduleId).length,
				open: live.filter((t) => ACTIVE_STATUSES.includes(t.status)).length,
				reopens: live.reduce((n, t) => n + (t.reopenCount || 0), 0),
				meanResolveMinutes: resolveTimes.length ? resolveTimes.reduce((a, b) => a + b, 0) / resolveTimes.length : null,
				averageRating: ratings.length ? ratings.reduce((a, b) => a + b, 0) / ratings.length : null,
				lastIncidentAt: live.find((t) => !t.scheduleId)?.createdAt ?? null,
			},
			schedules,
			history: tickets.map((t) => ({
				_id: t._id,
				title: t.title,
				status: t.status,
				severity: t.severity,
				createdAt: t.createdAt,
				resolvedAt: t.resolvedAt ?? null,
				closedAt: t.closedAt ?? null,
				reopenCount: t.reopenCount ?? 0,
				rating: t.rating ?? null,
				preventive: Boolean(t.scheduleId),
				deleted: t.active === false || undefined,
				// Names and links only for staff, admins, auditors, and the resident's own reports
				assignedTo: insider ? t.assignedTo?.name ?? null : undefined,
				canOpen: insider || String(t.userPosted) === String(req.accountId),
			})),
		})
	}catch(err){
		return fail(res, err, 'load the asset')
	}
})

router.post('/', async (req, res) => {
	try{
		const scope = await managerScope(req)
		const {fields, error} = await fieldsFrom(req.body ?? {}, false)
		if(error) return res.status(400).send({error})
		if(!manages(scope, fields.service)){
			return res.status(403).send({error: scope.canManage
				? `You can only add equipment for your teams' services. ${fields.service} belongs to another team.`
				: 'Only admins and team leads can add equipment'})
		}
		const asset = await Asset.create({...fields, createdBy: req.accountId})
		return res.status(201).send({asset: summary(asset), message: `${asset.name} added. Print its QR code and stick it on the equipment.`})
	}catch(err){
		const list = validationError(err)
		if(list) return res.status(400).send({error: list})
		return fail(res, err, 'add the equipment')
	}
})

router.patch('/:assetId', async (req, res) => {
	try{
		const scope = await managerScope(req)
		const asset = await Asset.findById(req.params.assetId)
		if(!asset) return res.status(404).send({error: 'Asset not found'})
		if(!manages(scope, asset.service)){
			return res.status(403).send({error: 'Only admins and the team lead for its service can change this equipment'})
		}
		const {fields, error} = await fieldsFrom(req.body ?? {}, true)
		if(error) return res.status(400).send({error})
		if(fields.service && !manages(scope, fields.service)){
			return res.status(403).send({error: `You can't move equipment to ${fields.service}, which belongs to another team`})
		}
		for(const key of ['name', 'location']) if(key in fields && !fields[key]) return res.status(400).send({error: `${key} can't be empty`})
		Object.assign(asset, fields)
		await asset.save()
		return res.send({asset: summary(asset), message: `${asset.name} saved`})
	}catch(err){
		const list = validationError(err)
		if(list) return res.status(400).send({error: list})
		return fail(res, err, 'save the equipment')
	}
})

// Retire (soft delete): old incidents keep pointing at it, but its code stops filing new ones
router.delete('/:assetId', async (req, res) => {
	try{
		const scope = await managerScope(req)
		const asset = await Asset.findById(req.params.assetId)
		if(!asset || asset.active === false) return res.status(404).send({error: 'Asset not found'})
		if(!manages(scope, asset.service)) return res.status(403).send({error: 'Only admins and the team lead for its service can retire this equipment'})
		await Asset.updateOne({_id: asset._id}, Asset.deletionUpdate(req.accountId, true))
		return res.send({message: `${asset.name} retired. Its QR code no longer opens new reports; its history stays.`})
	}catch(err){
		return fail(res, err, 'retire the equipment')
	}
})

router.post('/:assetId/restore', async (req, res) => {
	try{
		const scope = await managerScope(req)
		const asset = await Asset.findById(req.params.assetId)
		if(!asset || asset.active !== false) return res.status(404).send({error: 'Retired asset not found'})
		if(!manages(scope, asset.service)) return res.status(403).send({error: 'Only admins and the team lead for its service can restore this equipment'})
		await Asset.updateOne({_id: asset._id}, Asset.deletionUpdate(req.accountId, false))
		return res.send({message: `${asset.name} is back in service, and its QR code works again`})
	}catch(err){
		return fail(res, err, 'restore the equipment')
	}
})

module.exports = app => app.use('/assets', router)
