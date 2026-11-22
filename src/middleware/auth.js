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

  // Instant Revocation Check for Tier 3 members
  const tier = getUserTier(decoded);
  let membershipStatus = decoded.membershipStatus || 'active';
  let permissions = decoded.permissions;

  // Real-time database check for Tier 3 members to enforce instant revocation
  if (tier === 'tier3_member') {
    try {
      const liveUser = await User.findById(decoded.id).select('membershipStatus permissions tier workspaceOwnerId');
      if (!liveUser || liveUser.membershipStatus === 'revoked') {
        return res.status(403).json({
          success: false,
          error: 'Access Revoked: Your access has been revoked by the workspace administrator.'
        });
      }
      membershipStatus = liveUser.membershipStatus;
      permissions = liveUser.permissions;
    } catch (_) {
      // In case of transient DB error, fall back to decoded token status
    }
  }

  if (membershipStatus === 'revoked') {
    return res.status(403).json({
      success: false,
      error: 'Access Revoked: Your access has been revoked by the workspace administrator.'
    });
  }

  const isOwner = tier === 'tier2_owner' || decoded.role === 'admin';
  const effectivePermissions = permissions || {
    canCreateNetwork: isOwner,
    canDeleteNetwork: isOwner,
    canRestartNetwork: true,
    canViewLogs: true
  };

  req.user = {
    id: String(decoded.id),
    role: decoded.role,
    tier,
    workspaceType: decoded.workspaceType || 'company',
    workspaceOwnerId: decoded.workspaceOwnerId ? String(decoded.workspaceOwnerId) : (isOwner ? String(decoded.id) : null),
    membershipStatus,
    permissions: effectivePermissions,
    companyName: decoded.companyName,
    walletAddress: decoded.walletAddress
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
