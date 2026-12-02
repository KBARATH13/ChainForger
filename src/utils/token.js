const jwt = require('jsonwebtoken');
const { JWT_SECRET } = require('../middleware/auth');
const getUserTier = require('./userTier');

/**
 * Standard JWT Token Generation Helper
 * Creates a signed token valid for 7 days with user identity claims.
 */
const generateToken = (user) => {
  const tier = getUserTier(user);
  const isOwner = user.role === 'admin' || tier === 'tier2_owner' || user.isOrganizationOwner;
  const permissions = user.permissions || {
    canCreateNetwork: isOwner,
    canDeleteNetwork: isOwner,
    canStopNetwork: true,
    canRestartNetwork: true,
    canViewLogs: true
  };

  return jwt.sign(
    {
      id: user._id,
      email: user.email,
      role: user.role,
      tier,
      workspaceType: user.workspaceType || 'company',
      workspaceOwnerId: user.workspaceOwnerId || (isOwner ? user._id : null),
      membershipStatus: user.membershipStatus || 'active',
      permissions,
      companyName: user.companyName,
      walletAddress: user.walletAddress
    },
    JWT_SECRET,
    { expiresIn: '7d' }
  );
};

module.exports = {
  generateToken
};
