const mongoose = require('mongoose');

const RetainedAnvilStateSchema = new mongoose.Schema(
  {
    networkId: { type: String, required: true, index: true },
    companyName: { type: String, required: true },
    retentionDirectory: { type: String, required: true, unique: true },
    files: [{ type: String, required: true }],
    deletedAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true, index: true }
  },
  { timestamps: true }
);

module.exports = mongoose.model('RetainedAnvilState', RetainedAnvilStateSchema);
