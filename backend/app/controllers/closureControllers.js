// Closure confirmation and rating (Sprint 5 novel feature). Only the reporter, only while Resolved.
//   POST /tickets/:ticketId/confirm  { rating? (1-5) }  "It's fixed": closes it, saves the rating
//   POST /tickets/:ticketId/reopen   { comment? }       "Still broken": back to Open, same technician,
//                                                       one severity higher, escalation starts again
// With no answer for 72 hours, the housekeeping job closes it (helpers/housekeeping.js).
const express = require('express')
const { isValidObjectId } = require('mongoose')
const Ticket = require('../models/tickets')
const User = require('../models/user')
const authMiddleware = require('../middleware/authMiddleWare')
const { isTicketOwner } = require('../helpers/tickets')
const { notifyAssigned } = require('../helpers/notify')

const router = express.Router()
router.use(authMiddleware)
router.param('ticketId', (req, res, next, id) =>
	isValidObjectId(id) ? next() : res.status(404).send({error: 'Ticket not found'}))

// The ticket, if this user filed it and it's waiting for their answer
async function waitingForReporter(req, res) {
	const ticket = await Ticket.findById(req.params.ticketId)
	if(!ticket || ticket.active === false){
		res.status(404).send({error: 'Ticket not found'})
		return null
	}
	if(!isTicketOwner(req.accountId, ticket)){
		res.status(403).send({error: 'Only the person who reported this incident can confirm or reopen it'})
		return null
	}
	if(ticket.status !== 'Resolved'){
		res.status(409).send({error: `This incident is ${ticket.status}. You can confirm or reopen it once it's marked Resolved.`})
		return null
	}
	return ticket
}

router.post('/:ticketId/confirm', async (req, res) => {
	try{
		const rating = req.body?.rating
		if(rating !== undefined && rating !== null && !(Number.isInteger(rating) && rating >= 1 && rating <= 5)){
			return res.status(400).send({error: 'Rating must be a whole number from 1 to 5'})
		}
		const ticket = await waitingForReporter(req, res)
		if(!ticket) return
		const now = new Date()
		const set = {status: 'Closed', closedAt: now, confirmedAt: now, resolved: true}
		if(rating) set.rating = rating
		const updated = await Ticket.findOneAndUpdate(
			{_id: ticket._id, status: 'Resolved'},
			{$set: set, $push: {events: {type: 'confirmed', actor: req.accountId, from: 'Resolved', to: 'Closed', comment: rating ? `Rated ${rating} of 5` : undefined, createdAt: now}}},
			{returnDocument: 'after'})
		if(!updated) return res.status(409).send({error: 'This incident just changed. Reload and try again.'})
		return res.send({ticket: updated, message: 'Thanks! The incident is closed.'})
	}catch(err){
		console.log(err)
		return res.status(500).send({error: 'Failed to confirm the fix'})
	}
})

router.post('/:ticketId/reopen', async (req, res) => {
	try{
		const comment = typeof req.body?.comment === 'string' ? req.body.comment.trim().slice(0, 500) : ''
		const ticket = await waitingForReporter(req, res)
		if(!ticket) return
		const now = new Date()
		const severity = Math.min(4, Number(ticket.severity) + 1)
		const updated = await Ticket.findOneAndUpdate(
			{_id: ticket._id, status: 'Resolved'},
			{
				// Same technician keeps it (assignedTo is unchanged); escalation starts again
				$set: {status: 'Open', severity, resolved: false, escalationLevel: 0, escalationClockAt: now},
				$unset: {resolvedAt: 1, escalationExhaustedAt: 1},
				$inc: {reopenCount: 1},
				$push: {events: {type: 'reopened', actor: req.accountId, from: 'Resolved', to: 'Open', comment: comment || 'The problem is still there', createdAt: now}},
			},
			{returnDocument: 'after'})
		if(!updated) return res.status(409).send({error: 'This incident just changed. Reload and try again.'})
		if(updated.assignedTo){
			const me = await User.findById(req.accountId).select('name')
			await notifyAssigned(updated, updated.assignedTo, {how: 'reopened', by: me?.name})
		}
		return res.send({ticket: updated, message: 'Reopened. It went back to the same technician at a higher priority.'})
	}catch(err){
		console.log(err)
		return res.status(500).send({error: 'Failed to reopen the incident'})
	}
})

module.exports = app => app.use('/tickets', router)
