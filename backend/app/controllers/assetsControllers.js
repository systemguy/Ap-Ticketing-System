// Scanning an asset's QR code (Sprint 5 novel feature).
//   GET /assets/:code          any logged-in user: what the asset is, to fill in the report form
//   GET /assets/:code/history  staff of its team, its lead, admins and auditors: every incident on it
// A wrong code is 404; a retired asset is 410 (gone), and no incident can be filed against it.
const express = require('express')
const Asset = require('../models/asset')
const Ticket = require('../models/tickets')
const User = require('../models/user')
const authMiddleware = require('../middleware/authMiddleWare')
const { ticketTeam } = require('../helpers/tickets')

const router = express.Router()
router.use(authMiddleware)

async function findAsset(req, res) {
	const code = String(req.params.code || '').trim().toUpperCase()
	const asset = /^[A-Z0-9]{4,16}$/.test(code) ? await Asset.findOne({code}) : null
	if(!asset){
		res.status(404).send({error: 'This QR code doesn\'t match any asset'})
		return null
	}
	return asset
}

router.get('/:code', async (req, res) => {
	try{
		const asset = await findAsset(req, res)
		if(!asset) return
		if(asset.active === false){
			return res.status(410).send({error: `${asset.name} has been retired. Report the problem through the normal form instead.`})
		}
		return res.send({asset: {code: asset.code, name: asset.name, service: asset.service, location: asset.location}})
	}catch(err){
		console.log(err)
		return res.status(500).send({error: 'Failed to look up the asset'})
	}
})

router.get('/:code/history', async (req, res) => {
	try{
		const asset = await findAsset(req, res)
		if(!asset) return
		const [me, team] = await Promise.all([User.findById(req.accountId).select('role team'), ticketTeam({service: asset.service})])
		const allowed = ['admin', 'auditor'].includes(me?.role) || (team && (me?.team === team.name || String(team.lead) === String(req.accountId)))
		if(!allowed){
			return res.status(403).send({error: 'Only the team that services this asset can see its history'})
		}
		const tickets = await Ticket.find({assetId: asset._id}).select('title status severity createdAt resolvedAt active assignedTo').sort({createdAt: -1}).populate('assignedTo', 'name')
		return res.send({
			asset: {code: asset.code, name: asset.name, service: asset.service, location: asset.location, active: asset.active !== false},
			incidents: tickets,
		})
	}catch(err){
		console.log(err)
		return res.status(500).send({error: 'Failed to load the asset history'})
	}
})

module.exports = app => app.use('/assets', router)
