const mongoose = require('../../database')
const { softDelete } = require('../helpers/softDelete')

// A piece of equipment with a QR code (Sprint 5 novel feature): washer, elevator, gate, HVAC unit...
// Scanning the code opens the report form with the service and location filled in.
const AssetSchema = new mongoose.Schema({
	name: { type: String, required: true, trim: true },
	// Short code printed in the QR code, e.g. "K7Q2M9XP"
	code: { type: String, required: true, unique: true },
	// The service that fixes it (by name, like tickets) and where it is
	service: { type: String, required: true },
	location: { type: String, required: true, trim: true },
	notes: { type: String, trim: true },
	createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
}, { timestamps: true })

// Retiring an asset only flags it (see helpers/softDelete.js)
AssetSchema.plugin(softDelete)

module.exports = mongoose.model('Asset', AssetSchema)
