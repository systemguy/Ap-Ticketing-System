const mongoose = require('../../database')
const { softDelete } = require('../helpers/softDelete')

// Sprint 5: a recurring preventive maintenance task, e.g. "Replace HVAC filters every 90 days"
// or "Test smoke detectors every year". When it comes due, the scheduler files an incident and
// assigns it through the on-call rotation (see helpers/maintenance.js).
const UNITS = ['days', 'months', 'years']

const MaintenanceScheduleSchema = new mongoose.Schema({
	title: { type: String, required: [true, 'Title is required'], trim: true, maxlength: [120, 'Title must be 120 characters or fewer'] },
	description: { type: String, required: [true, 'Instructions are required'], trim: true, maxlength: [1000, 'Instructions must be 1000 characters or fewer'] },
	// The service the incident is filed under; its team gets the work
	service: { type: String, required: [true, 'Service is required'] },
	// Optional QR asset the task is for (its history then shows the preventive work too)
	assetId: { type: mongoose.Schema.Types.ObjectId, ref: 'Asset' },
	location: { type: String, required: [true, 'Location is required'], trim: true, maxlength: [80, 'Location must be 80 characters or fewer'] },
	// Repeats every `every` days, months or years, counted from startDate (so a task that starts
	// on Jan 31 monthly runs Feb 28, Mar 31, Apr 30, and doesn't drift)
	every: { type: Number, required: true, min: [1, 'Repeat at least every 1'], max: [3650, 'That is too far apart'], validate: { validator: Number.isInteger, message: 'Repeat must be a whole number' } },
	unit: { type: String, enum: { values: UNITS, message: 'Repeat unit must be days, months or years' }, required: true },
	startDate: { type: String, required: true }, // YYYY-MM-DD, Central time
	// The next due date and which repetition it is (0 is startDate)
	nextDue: { type: String, required: true },
	occurrence: { type: Number, default: 0 },
	severity: { type: Number, required: true, min: 1, max: 4 },
	// Safety-critical tasks escalate like any other incident if nobody acknowledges them
	safetyCritical: { type: Boolean, default: false },
	paused: { type: Boolean, default: false },
	lastRunAt: Date,
	lastTicket: { type: mongoose.Schema.Types.ObjectId, ref: 'Ticket' },
	createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true })

MaintenanceScheduleSchema.plugin(softDelete)

module.exports = mongoose.model('MaintenanceSchedule', MaintenanceScheduleSchema)
module.exports.UNITS = UNITS
