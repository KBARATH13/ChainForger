const mongoose = require('mongoose');

const RetainedNetworkVolumeSchema = new mongoose.Schema({
  volumeName: { type: String, required: true, unique: true },
  networkId: { type: String, required: true },
  companyName: { type: String, required: true },
  deletedAt: { type: Date, required: true },
  expiresAt: { type: Date, required: true, index: true }
});

module.exports = mongoose.model('RetainedNetworkVolume', RetainedNetworkVolumeSchema);
