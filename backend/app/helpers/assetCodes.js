// Sprint 5: QR codes for assets. The code is what the QR label holds (as part of a link to
// /scan/<code>). 8 characters from an alphabet without look-alikes (no 0/O or 1/I/L), e.g. "K7QX4M2P",
// so it can also be typed in by hand if a label is damaged.
const crypto = require('crypto')

const ASSET_KINDS = ['Washer', 'Dryer', 'Elevator', 'Gate', 'HVAC unit', 'Water heater', 'Appliance', 'Lighting', 'Other']
const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'
const CODE_FORMAT = /^[2-9A-HJKMNP-Z]{8}$/

function newAssetCode() {
	// Rejection sampling keeps every character equally likely
	let code = ''
	while (code.length < 8) {
		for (const b of crypto.randomBytes(16)) {
			if (b < 248 && code.length < 8) code += CODE_ALPHABET[b % CODE_ALPHABET.length]
		}
	}
	return code
}

const isAssetCode = (s) => typeof s === 'string' && CODE_FORMAT.test(s)

module.exports = { ASSET_KINDS, CODE_ALPHABET, newAssetCode, isAssetCode }
