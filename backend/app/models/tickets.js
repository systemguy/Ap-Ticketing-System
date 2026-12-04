const mongoose = require('../../database')
const { softDelete } = require('../helpers/softDelete')


// Timeline entries the system adds on its own (no person did them)
// auto_closed: nobody confirmed or reopened a resolved ticket within 72 hours (Sprint 5)
// scheduled: a preventive maintenance schedule filed this ticket (Sprint 5)
const SYSTEM_EVENTS = ['auto_assigned', 'escalated', 'final_escalation', 'auto_closed', 'scheduled']

// One timeline entry. Only the backend writes these, and nobody can edit them.
const EventSchema = new mongoose.Schema({
	// created, status_change, assignment_change, edited, comment (reporter), note (solver),
	// plus system ones: auto_assigned (to on call), escalated, final_escalation.
	// Sprint 5: confirmed (reporter says it's fixed), reopened (reporter says it isn't), rated,
	// and the system ones auto_closed and scheduled.
	type: { type: String, required: true },
	actor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: function () { return !SYSTEM_EVENTS.includes(this.type) } },
	from: String, // previous status, or previous assignee's name
	to: String, // new status, or new assignee's name
	fields: { type: [String], default: undefined }, // edited: which details changed
	level: Number, // escalated: the level the ticket moved to (1 is the first escalation)
	skipped: Boolean, // escalated: skipped while catching up, so nobody was notified
	comment: String, // comment or note text; for escalated, why nobody new got the ticket
	rating: Number, // rated: the stars given (1 to 5)
	createdAt: { type: Date, default: Date.now },
})

const TicketScheme= new mongoose.Schema({
	ticketId:{
		type: String,
		required: false,
		select: true,
	},
	userPosted:{
		type:mongoose.Schema.Types.ObjectId,
		ref: 'User',
		required: true,
		select: true
	},
	title:{
		type: String,
		required: true,
		select: true
	},
	type:{
		type:String,
		required: true,
		select: true
	},
	description:{
		type: String,
		required: true,
		select: true
	},
	userComment:{
		type: String,
		required: false,
		select: true
	},
	solverComment:{
		type: String,
		required: false,
		select: true
	},
	severity:{
		type: Number,
		required: true,
		select: true
	},
	service: {
		type: String,
		ref: 'Service',
		required: true,
		select: true
	},
	status:{
		type: String,
		required: true,
		select: true
	},
	createdAt:{
		type: Date,
		required: true,
		select: true
	},
	acknowledgedAt:{
		type: Date,
		required:false,
		select: true
	},
	investigatingAt:{
		type: Date,
		required: false,
		select: true
	},
	resolvedAt:{
		type: Date,
		required: false,
		select: true
	},
	closedAt:{
		type: Date,
		required: false,
		select: true
	},
	unit:{
		type:String,
		required:  true,
		select: true
	},
	resolved:{
		type: Boolean,
		required: false,
		select: true
	},
	// Solver who acknowledged the ticket
	assignedTo:{
		type: mongoose.Schema.Types.ObjectId,
		ref: 'User',
		required: false,
		select: true
	},
	// Escalation: how many levels of the team's policy this ticket has gone through, and when
	// the current level's clock started (empty means it started when the ticket was filed).
	// Both reset when the ticket is reopened.
	escalationLevel:{
		type: Number,
		default: 0,
		select: true
	},
	escalationClockAt:{
		type: Date,
		required: false,
		select: true
	},
	// Set when the ticket reaches the final escalation step (unassigned and pinned).
	// Cleared when someone acknowledges or reopens it.
	escalationExhaustedAt:{
		type: Date,
		required: false,
		select: true
	},
	// Optional photo from the reporter. Not included in ticket lists, only on the ticket page.
	photo:{
		type: String,
		required: false,
		select: false,
		maxlength: [3 * 1024 * 1024, 'Photo is too large'],
	},
	// ---- Sprint 5 novel features ----
	// QR asset this incident is about (filed by scanning its code, or picked by staff)
	assetId:{
		type: mongoose.Schema.Types.ObjectId,
		ref: 'Asset',
		required: false,
		select: true
	},
	// Preventive maintenance: the schedule that filed this ticket, and which due date it was for.
	// The pair is unique, so running the scheduler twice can never file the same task twice.
	scheduleId:{
		type: mongoose.Schema.Types.ObjectId,
		ref: 'MaintenanceSchedule',
		required: false,
		select: true
	},
	scheduleDue:{
		type: String, // YYYY-MM-DD, Central time
		required: false,
		select: true
	},
	// Only safety-critical preventive tasks escalate when nobody acknowledges them
	safetyCritical:{
		type: Boolean,
		required: false,
		select: true
	},
	// Closure confirmation: the reporter confirms the fix (or it closes itself after 72 hours)
	confirmedAt:{
		type: Date,
		required: false,
		select: true
	},
	// How many times the reporter said the fix didn't work
	reopenCount:{
		type: Number,
		default: 0,
		select: true
	},
	// The reporter's rating of the fix, a whole number from 1 to 5
	rating:{
		type: Number,
		required: false,
		min: [1, 'Rating must be from 1 to 5'],
		max: [5, 'Rating must be from 1 to 5'],
		validate: { validator: Number.isInteger, message: 'Rating must be a whole number from 1 to 5' },
		select: true
	},
	ratedAt:{
		type: Date,
		required: false,
		select: true
	},
	// The ticket's timeline: who did what and when, oldest first
	events: [EventSchema]

})


// Deleting only flags it (see helpers/softDelete.js)
TicketScheme.plugin(softDelete)

// One ticket per schedule per due date (see scheduleId above)
TicketScheme.index({scheduleId: 1, scheduleDue: 1}, {unique: true, partialFilterExpression: {scheduleId: {$exists: true}}})
TicketScheme.index({assetId: 1, createdAt: -1})
// The auto-close job looks for Resolved tickets by when they were resolved
TicketScheme.index({status: 1, resolvedAt: 1})

const ticket = mongoose.model('Ticket', TicketScheme)

module.exports = ticket
module.exports.SYSTEM_EVENTS = SYSTEM_EVENTS
