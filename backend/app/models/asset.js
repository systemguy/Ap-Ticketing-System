const mongoose = require('../../database')
const { softDelete } = require('../helpers/softDelete')

// Sprint 5: a piece of equipment with a QR code (a washer, an elevator, a gate, an HVAC unit).
// Scanning the code opens a new incident with the asset and its location filled in, and the
// asset's page lists every incident filed against it.
//
// Retiring an asset is a soft delete (see helpers/softDelete.js): its code stops working for new
// reports, but its history stays.

const { ASSET_KINDS, newAssetCode, isAssetCode } = require('../helpers/assetCodes')

const AssetSchema = new mongoose.Schema({
	// What the QR code holds (as part of a link to /scan/<code>). Unique, never reused.
	code: { type: String, required: true, unique: true, default: newAssetCode },
	name: { type: String, required: [true, 'Name is required'], trim: true, maxlength: [80, 'Name must be 80 characters or fewer'] },
	kind: { type: String, enum: { values: ASSET_KINDS, message: 'Pick a kind from the list' }, default: 'Other' },
	// The service its incidents are filed under; that service's team fixes it
	service: { type: String, required: [true, 'Service is required'] },
	// Where it is. Copied into the "Location" of incidents filed by scanning it.
	location: { type: String, required: [true, 'Location is required'], trim: true, maxlength: [80, 'Location must be 80 characters or fewer'] },
	notes: { type: String, trim: true, maxlength: [500, 'Notes must be 500 characters or fewer'] },
	installedOn: { type: String }, // YYYY-MM-DD, optional
	createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
}, { timestamps: true })

AssetSchema.plugin(softDelete)

module.exports = mongoose.model('Asset', AssetSchema)
module.exports.ASSET_KINDS = ASSET_KINDS
module.exports.newAssetCode = newAssetCode
module.exports.isAssetCode = isAssetCode
