const jwt = require('jsonwebtoken');
const User = require('../models/User');
const getUserTier = require('../utils/userTier');

const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
  throw new Error('JWT_SECRET environment variable must be configured.');
}

const authenticate = async (req, res, next) => {
  const authHeader = req.headers.authorization;
  const token = authHeader && authHeader.startsWith('Bearer ')
    ? authHeader.slice('Bearer '.length).trim()
    : null;

  if (!token) {
    return res.status(401).json({
      success: false,
      error: 'Authentication required. Provide a valid Bearer token.'
    });
  }

  let decoded;
  try {
    decoded = jwt.verify(token, JWT_SECRET);
  } catch {
    return res.status(401).json({ success: false, error: 'Invalid or expired token.' });
  }

  if (!decoded || typeof decoded !== 'object' || !decoded.id ||
      !['admin', 'developer', 'auditor'].includes(decoded.role) ||
      typeof decoded.companyName !== 'string' || !decoded.companyName) {
    return res.status(401).json({ success: false, error: 'Invalid or expired token.' });
  }

  let liveUser;
  try {
    liveUser = await User.findById(decoded.id)
      .select('membershipStatus permissions tier role workspaceType workspaceOwnerId companyName walletAddress');
  } catch (err) {
    console.error('[Authentication] Live membership verification failed:', err.message);
    return res.status(503).json({ success: false, error: 'Unable to verify live workspace membership.' });
  }

  if (!liveUser || liveUser.membershipStatus !== 'active') {
    return res.status(403).json({
      success: false,
      error: liveUser?.membershipStatus === 'revoked'
        ? 'Access Revoked: Your access has been revoked by the workspace administrator.'
        : 'Workspace access is not active.'
    });
  }

  const tier = getUserTier(liveUser);
  const permissions = liveUser.permissions;
  const isOwner = tier === 'tier2_owner' || liveUser.role === 'admin';
  const effectivePermissions = permissions || {
    canCreateNetwork: isOwner,
    canDeleteNetwork: isOwner,
    canStopNetwork: true,
    canRestartNetwork: true,
    canViewLogs: true
  };

  req.user = {
    id: String(decoded.id),
    role: liveUser.role,
    tier,
    workspaceType: liveUser.workspaceType || 'company',
    workspaceOwnerId: liveUser.workspaceOwnerId
      ? String(liveUser.workspaceOwnerId)
      : (isOwner ? String(decoded.id) : null),
    membershipStatus: liveUser.membershipStatus,
    permissions: effectivePermissions,
    companyName: liveUser.companyName,
    walletAddress: liveUser.walletAddress
  };
  req.authMethod = 'jwt';
  return next();
};

const requireRole = (...allowed) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ success: false, error: 'Unauthenticated' });
    }

    if (allowed.length > 0 && !allowed.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        error: `Forbidden: role "${req.user.role}" does not have required privileges.`
      });
    }

    return next();
  };
};

const requireTier = (...allowedTiers) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ success: false, error: 'Unauthenticated' });
    }

    if (allowedTiers.length > 0 && !allowedTiers.includes(req.user.tier)) {
      return res.status(403).json({
        success: false,
        error: `Forbidden: tier "${req.user.tier}" does not have required privileges.`
      });
    }

    return next();
  };
};

const requirePermission = (permissionKey) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ success: false, error: 'Unauthenticated' });
    }

    if (req.user.tier === 'tier1_admin' || req.user.tier === 'tier2_owner') {
      return next();
    }

    if (req.user.permissions && req.user.permissions[permissionKey] === true) {
      return next();
    }
    if (permissionKey === 'canStopNetwork' &&
        req.user.permissions?.canStopNetwork === undefined &&
        req.user.permissions?.canRestartNetwork === true) {
      return next();
    }

    return res.status(403).json({
      success: false,
      error: `Forbidden: You do not have permission to perform this action (${permissionKey}). Contact your workspace administrator for access.`
    });
  };
};

module.exports = {
  authenticate,
  requireRole,
  requireTier,
  requirePermission,
  JWT_SECRET
};
