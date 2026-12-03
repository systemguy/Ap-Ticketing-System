const mongoose = require('../../database')
const { softDelete } = require('../helpers/softDelete')

// A recurring maintenance task (Sprint 5 novel feature), e.g. "Replace HVAC filters" every 90 days.
// When it's due, the scheduler files an incident for it through the normal on-call assignment.
const MaintenanceScheduleSchema = new mongoose.Schema({
	title: { type: String, required: true, trim: true },
	service: { type: String, required: true },
	everyDays: { type: Number, required: true, min: 1, max: 730 },
	// When the next incident gets filed (8:00 AM Central on the due day)
	nextDue: { type: Date, required: true },
	// Safety-critical tasks are filed as Critical, so they escalate fast if nobody takes them
	safetyCritical: { type: Boolean, default: false },
	severity: { type: Number, min: 1, max: 4, default: 2 },
	location: { type: String, trim: true, default: 'Building' },
	assetId: { type: mongoose.Schema.Types.ObjectId, ref: 'Asset' },
	lastRunAt: { type: Date },
	lastTicket: { type: mongoose.Schema.Types.ObjectId, ref: 'Ticket' },
	createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
}, { timestamps: true })

MaintenanceScheduleSchema.plugin(softDelete)

module.exports = mongoose.model('MaintenanceSchedule', MaintenanceScheduleSchema)
