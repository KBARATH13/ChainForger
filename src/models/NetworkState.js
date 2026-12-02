const mongoose = require('mongoose');

const NetworkStateSchema = new mongoose.Schema({
  networkId: { type: String, required: true, index: true },
  workspaceOwnerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  contractAddress: { type: String, required: true, lowercase: true },
  sender: { type: String, required: true, lowercase: true },
  key: { type: String, default: '' },
  value: { type: String, default: '' },
  eventTimestamp: { type: Date, required: true },
  blockNumber: { type: Number, required: true },
  blockHash: { type: String, required: true },
  transactionHash: { type: String, required: true },
  logIndex: { type: Number, required: true }
}, { timestamps: true });

NetworkStateSchema.index({ networkId: 1, transactionHash: 1, logIndex: 1 }, { unique: true });

module.exports = mongoose.model('NetworkState', NetworkStateSchema);
