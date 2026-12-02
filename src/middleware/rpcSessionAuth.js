const crypto = require('crypto');
const RpcGatewaySession = require('../models/RpcGatewaySession');
const User = require('../models/User');
const getUserTier = require('../utils/userTier');

function hashGatewayToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

async function authenticateRpcSession(req, res, next) {
  const token = typeof req.query.gatewayToken === 'string'
    ? req.query.gatewayToken
    : null;
  if (!token || !/^cfg_rpc_[a-f0-9]{64}$/.test(token)) {
    return res.status(401).json({
      success: false,
      error: 'A valid short-lived MetaMask gateway grant is required.'
    });
  }

  try {
    const networkId = req.params.networkId ||
      decodeURIComponent((req.path || '').split('/').filter(Boolean)[0] || '');
    const session = await RpcGatewaySession.findOne({
      tokenHash: hashGatewayToken(token),
      networkId,
      revokedAt: null,
      expiresAt: { $gt: new Date() }
    });
    if (!session) {
      return res.status(401).json({
        success: false,
        error: 'MetaMask gateway grant is invalid, expired, or disconnected.'
      });
    }

    const user = await User.findById(session.userId)
      .select('membershipStatus companyName role tier workspaceOwnerId permissions walletAddress');
    if (!user || user.membershipStatus !== 'active') {
      return res.status(403).json({ success: false, error: 'Workspace access is not active.' });
    }

    const tier = getUserTier(user);
    const workspaceOwnerId = user.workspaceOwnerId || (tier === 'tier2_owner' ? user._id : null);
    if (!workspaceOwnerId || String(workspaceOwnerId) !== String(session.workspaceOwnerId)) {
      return res.status(403).json({ success: false, error: 'MetaMask grant is no longer valid for this workspace.' });
    }

    req.user = {
      id: String(user._id),
      companyName: user.companyName,
      role: user.role,
      tier,
      workspaceOwnerId: String(workspaceOwnerId),
      permissions: user.permissions,
      walletAddress: user.walletAddress
    };
    req.authMethod = 'rpc-session';
    req.rpcSession = session;
    await RpcGatewaySession.updateOne(
      { _id: session._id, revokedAt: null },
      { $set: { lastUsedAt: new Date() } }
    );
    return next();
  } catch (err) {
    console.error('[MetaMask Gateway] Could not validate gateway grant:', err.message);
    return res.status(503).json({ success: false, error: 'Unable to verify MetaMask gateway access.' });
  }
}

module.exports = { authenticateRpcSession, hashGatewayToken };
