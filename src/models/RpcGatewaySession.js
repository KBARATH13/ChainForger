const mongoose = require('mongoose');

const RpcGatewaySessionSchema = new mongoose.Schema(
  {
    tokenHash: { type: String, required: true, unique: true, index: true },
    userId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
    workspaceOwnerId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
    networkId: { type: String, required: true, index: true },
    role: { type: String, enum: ['admin', 'developer', 'auditor'], required: true },
    expiresAt: { type: Date, required: true },
    revokedAt: { type: Date, default: null },
    lastUsedAt: { type: Date, default: null }
  },
  { timestamps: true }
);

RpcGatewaySessionSchema.index({ networkId: 1, userId: 1, revokedAt: 1 });

module.exports = mongoose.model('RpcGatewaySession', RpcGatewaySessionSchema);
