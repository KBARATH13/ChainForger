const User = require('../models/User');
const getUserTier = require('../utils/userTier');

async function verifyWorkspaceUser(req, res, next, apiKey) {
  try {
    const query = apiKey ? User.findOne({ apiKey }) : User.findById(req.user.id);
    const user = await query.select('membershipStatus companyName role tier workspaceOwnerId permissions walletAddress');
    if (!user && apiKey) {
      return res.status(401).json({ success: false, error: 'Invalid API key.' });
    }
    if (!user || user.membershipStatus !== 'active') {
      return res.status(403).json({ success: false, error: 'Workspace access is not active.' });
    }
    const tier = getUserTier(user);
    const ownerId = user.workspaceOwnerId || (tier === 'tier2_owner' ? user._id : null);
    req.user = {
      id: String(user._id),
      companyName: user.companyName,
      role: user.role,
      tier,
      workspaceOwnerId: ownerId ? String(ownerId) : null,
      permissions: user.permissions,
      walletAddress: user.walletAddress
    };
    return next();
  } catch (err) {
    console.error('[Workspace Access] Could not verify membership:', err.message);
    return res.status(503).json({ success: false, error: 'Unable to verify workspace access.' });
  }
}

function canAccessWorkspaceNetwork(user, network) {
  if (!network) return false;
  if (user?.role === 'admin') return true;
  return Boolean(user?.workspaceOwnerId && network.workspaceOwnerId &&
    String(user.workspaceOwnerId) === String(network.workspaceOwnerId));
}

module.exports = { verifyWorkspaceUser, canAccessWorkspaceNetwork };
