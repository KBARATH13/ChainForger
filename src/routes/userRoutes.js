const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const { ethers } = require('ethers');
const { SiweMessage } = require('siwe');
const User = require('../models/User');
const { authenticate, requireRole, requireTier } = require('../middleware/auth');
const { generateToken } = require('../utils/token');
const getUserTier = require('../utils/userTier');
const workspaceOwnerIdFor = (user) =>
  user.tier === 'tier2_owner' || user.role === 'admin'
    ? String(user.id || user._id)
    : String(user.workspaceOwnerId || '');

const ownsWorkspaceMember = (actor, member) => {
  const ownerId = workspaceOwnerIdFor(actor);
  return Boolean(ownerId) && String(member.workspaceOwnerId || '') === ownerId;
};

/**
 * POST /refresh
 * Refreshes an active token, extending validity for another 7 days
 */
router.post('/refresh', authenticate, async (req, res) => {
  try {
    const user = await User.findById(req.user.id);
    if (!user) {
      return res.status(401).json({ success: false, error: 'User not found.' });
    }
    const token = generateToken(user);
    return res.json({
      success: true,
      message: 'Token refreshed successfully',
      token,
      user: {
        id: user._id,
        email: user.email,
        companyName: user.companyName,
        walletAddress: user.walletAddress,
        role: user.role,
        apiKey: user.apiKey
      }
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * GET /profile
 * Retrieves profile of currently authenticated user
 */
router.get('/profile', authenticate, async (req, res) => {
  try {
    const user = await User.findById(req.user.id);
    if (!user) {
      return res.status(404).json({ success: false, error: 'User not found.' });
    }

    const tier = getUserTier(user);

    if (!user.inviteCode && (tier === 'tier2_owner' || user.isOrganizationOwner)) {
      user.generateInviteCode();
      await user.save();
    }

    return res.json({
      success: true,
      user: {
        id: user._id,
        email: user.email,
        companyName: user.companyName,
        walletAddress: user.walletAddress,
        role: user.role,
        tier,
        workspaceType: user.workspaceType || 'company',
        workspaceOwnerId: user.workspaceOwnerId || (tier === 'tier2_owner' ? user._id : null),
        membershipStatus: user.membershipStatus || 'active',
        permissions: user.permissions || {
          canCreateNetwork: tier !== 'tier3_member',
          canDeleteNetwork: tier !== 'tier3_member',
          canStopNetwork: true,
          canRestartNetwork: true,
          canViewLogs: true
        },
        inviteCode: user.inviteCode,
        apiKey: user.apiKey,
        createdAt: user.createdAt
      }
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * POST /api-key/rotate
 * Rotates organization live API key
 */
router.post('/api-key/rotate', authenticate, async (req, res) => {
  if (req.user.tier === 'tier3_member') {
    return res.status(403).json({
      success: false,
      error: 'Forbidden: Only workspace owners can rotate API keys.'
    });
  }
  try {
    const user = await User.findById(req.user.id);
    if (!user) {
      return res.status(404).json({ success: false, error: 'User not found.' });
    }
    const newApiKey = user.rotateApiKey();
    await user.save();
    return res.json({ success: true, message: 'API Key rotated successfully', apiKey: newApiKey });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * GET /team
 * Lists the caller's workspace or the Tier 1 read-only organization directory.
 */
router.get('/team', authenticate, requireTier('tier1_admin', 'tier2_owner', 'tier3_member'), async (req, res) => {
  try {
    const isPlatformAdmin = req.user.tier === 'tier1_admin';
    const ownerId = workspaceOwnerIdFor(req.user);
    const team = await User.find(isPlatformAdmin ? {} : {
      $or: [{ _id: ownerId }, { workspaceOwnerId: ownerId }]
    })
      .select(isPlatformAdmin
        ? 'email companyName walletAddress role tier workspaceType workspaceOwnerId membershipStatus createdAt'
        : 'email companyName walletAddress role tier workspaceType workspaceOwnerId membershipStatus permissions createdAt')
      .sort({ createdAt: -1 });

    const owner = isPlatformAdmin ? null : await User.findById(ownerId);

    let workspaceInviteCode = owner?.inviteCode;
    if (!workspaceInviteCode && owner) {
      workspaceInviteCode = owner.generateInviteCode();
      await owner.save();
    }

    const sanitizedTeam = team
      .filter((member) => !isPlatformAdmin || getUserTier(member) !== 'tier1_admin')
      .map((member) => {
        const sanitizedMember = {
          id: member._id,
          email: member.email,
          companyName: member.companyName,
          walletAddress: member.walletAddress,
          role: member.role,
          tier: getUserTier(member),
          workspaceType: member.workspaceType || 'company',
          workspaceOwnerId: member.workspaceOwnerId,
          membershipStatus: member.membershipStatus || 'active',
          createdAt: member.createdAt
        };

        if (!isPlatformAdmin) {
          sanitizedMember.permissions = member.permissions || {
            canCreateNetwork: member.tier !== 'tier3_member',
            canDeleteNetwork: member.tier !== 'tier3_member',
            canStopNetwork: true,
            canRestartNetwork: true,
            canViewLogs: true
          };
        }

        return sanitizedMember;
      });

    return res.json({
      success: true,
      count: sanitizedTeam.length,
      team: sanitizedTeam,
      inviteCode: isPlatformAdmin ? null : workspaceInviteCode
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * POST /team/invite
 * Tier 2 Owner (Company / Solo Dev) invites a collaborator (employee, friend, co-developer)
 * Supports inviting via Email, Ethereum Wallet Address, or both.
 */
router.post('/team/invite', authenticate, requireTier('tier2_owner'), async (req, res) => {
  try {
    const { email, walletAddress, role = 'developer', permissions = {}, workspaceType } = req.body;
    if (!email && !walletAddress) {
      return res.status(400).json({
        success: false,
        error: 'Either a collaborator email or Ethereum wallet address is required.'
      });
    }

    if (!['developer', 'auditor'].includes(role)) {
      return res.status(400).json({
        success: false,
        error: 'Invited members can only be developers or auditors.'
      });
    }

    let normalizedWallet = null;
    if (walletAddress) {
      if (typeof walletAddress !== 'string' || !ethers.isAddress(walletAddress)) {
        return res.status(400).json({
          success: false,
          error: 'A valid Ethereum public wallet address is required.'
        });
      }
      normalizedWallet = walletAddress.trim().toLowerCase();
    }

    const normalizedEmail = email ? email.trim().toLowerCase() : null;
    if (normalizedEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      return res.status(400).json({ success: false, error: 'A valid collaborator email is required.' });
    }
    const workspaceOwnerId = workspaceOwnerIdFor(req.user);

    // Check if wallet is already registered
    if (normalizedWallet) {
      const existingWalletUser = await User.findOne({ walletAddress: normalizedWallet });
      if (existingWalletUser) {
        if (!ownsWorkspaceMember(req.user, existingWalletUser)) {
          return res.status(400).json({
            success: false,
            error: 'This wallet address is already associated with another workspace.'
          });
        }
        // If already in this workspace, update their permissions/status
        const isAuditor = role === 'auditor';
        existingWalletUser.role = role;
        existingWalletUser.tier = 'tier3_member';
        if (existingWalletUser.membershipStatus === 'revoked') {
          return res.status(409).json({
            success: false,
            error: 'This member is revoked. Restore the account explicitly before changing invitation permissions.'
          });
        }
        existingWalletUser.membershipStatus = existingWalletUser.membershipStatus || 'invited';
        existingWalletUser.permissions = {
          canCreateNetwork: isAuditor ? false : Boolean(permissions.canCreateNetwork),
          canDeleteNetwork: isAuditor ? false : Boolean(permissions.canDeleteNetwork),
          canStopNetwork: permissions.canStopNetwork !== false,
          canRestartNetwork: permissions.canRestartNetwork !== false,
          canViewLogs: permissions.canViewLogs !== false
        };
        await existingWalletUser.save();
        return res.json({
          success: true,
          message: `Collaborator wallet ${normalizedWallet.slice(0, 8)}... updated in your workspace.`,
          user: {
            id: existingWalletUser._id,
            email: existingWalletUser.email,
            walletAddress: existingWalletUser.walletAddress,
            companyName: existingWalletUser.companyName,
            role: existingWalletUser.role,
            tier: existingWalletUser.tier,
            membershipStatus: existingWalletUser.membershipStatus,
            permissions: existingWalletUser.permissions
          }
        });
      }
    }

    // Check if email is already registered
    if (normalizedEmail) {
      const existingUser = await User.findOne({ email: normalizedEmail });
      if (existingUser) {
        if (!ownsWorkspaceMember(req.user, existingUser)) {
          return res.status(400).json({
            success: false,
            error: 'A user with this email address already belongs to another workspace.'
          });
        }
        // If already in this workspace, update their permissions/status
        const isAuditor = role === 'auditor';
        existingUser.role = role;
        existingUser.tier = 'tier3_member';
        if (existingUser.membershipStatus === 'revoked') {
          return res.status(409).json({
            success: false,
            error: 'This member is revoked. Restore the account explicitly before changing invitation permissions.'
          });
        }
        const activationToken = existingUser.membershipStatus === 'invited'
          ? existingUser.generateInviteToken()
          : null;
        if (normalizedWallet) existingUser.walletAddress = normalizedWallet;
        existingUser.permissions = {
          canCreateNetwork: isAuditor ? false : Boolean(permissions.canCreateNetwork),
          canDeleteNetwork: isAuditor ? false : Boolean(permissions.canDeleteNetwork),
          canStopNetwork: permissions.canStopNetwork !== false,
          canRestartNetwork: permissions.canRestartNetwork !== false,
          canViewLogs: permissions.canViewLogs !== false
        };
        await existingUser.save();
        return res.json({
          success: true,
          message: `Collaborator ${normalizedEmail} updated in your workspace.`,
          user: {
            id: existingUser._id,
            email: existingUser.email,
            walletAddress: existingUser.walletAddress,
            companyName: existingUser.companyName,
            role: existingUser.role,
            tier: existingUser.tier,
            membershipStatus: existingUser.membershipStatus,
            permissions: existingUser.permissions,
            activationCode: activationToken
          }
        });
      }
    }

    const targetEmail = normalizedEmail || `${normalizedWallet}@chainforger.eth`;
    const tempPassword = crypto.randomBytes(24).toString('hex');
    const isAuditor = role === 'auditor';
    const newUser = await User.create({
      email: targetEmail,
      password: tempPassword,
      companyName: req.user.companyName,
      companyNameKey: req.user.companyName.toLowerCase(),
      isOrganizationOwner: false,
      walletAddress: normalizedWallet || undefined,
      role,
      tier: 'tier3_member', // Invited users are Tier 3 Collaborators
      workspaceType: workspaceType || req.user.workspaceType || 'company',
      workspaceOwnerId,
      membershipStatus: 'invited',
      permissions: {
        canCreateNetwork: isAuditor ? false : Boolean(permissions.canCreateNetwork),
        canDeleteNetwork: isAuditor ? false : Boolean(permissions.canDeleteNetwork),
        canStopNetwork: permissions.canStopNetwork !== false,
        canRestartNetwork: permissions.canRestartNetwork !== false,
        canViewLogs: permissions.canViewLogs !== false
      }
    });
    const activationToken = normalizedEmail ? newUser.generateInviteToken() : null;
    await newUser.save();

    return res.status(201).json({
      success: true,
      message: normalizedWallet
        ? `Collaborator invited via wallet (${normalizedWallet.slice(0, 8)}...). They can sign in immediately using their Web3 wallet.`
        : `Collaborator invited via email (${targetEmail}).`,
      user: {
        id: newUser._id,
        email: newUser.email,
        walletAddress: newUser.walletAddress,
        companyName: newUser.companyName,
        role: newUser.role,
        tier: newUser.tier,
        workspaceType: newUser.workspaceType,
        membershipStatus: newUser.membershipStatus,
        permissions: newUser.permissions,
        activationCode: activationToken
      }
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * POST /team/:id/permissions
 * Tier 2 Workspace Owner updates permissions for a Tier 3 collaborator
 */
router.post('/team/:id/permissions', authenticate, requireTier('tier2_owner'), async (req, res) => {
  try {
    const targetUser = await User.findById(req.params.id);
    if (!targetUser) {
      return res.status(404).json({ success: false, error: 'User not found.' });
    }

    if (!ownsWorkspaceMember(req.user, targetUser)) {
      return res.status(403).json({ success: false, error: 'Forbidden: Cannot edit members of another workspace.' });
    }

    if (targetUser.tier === 'tier1_admin' || targetUser.tier === 'tier2_owner') {
      return res.status(400).json({ success: false, error: 'Cannot alter permissions of a workspace administrator.' });
    }

    const { canCreateNetwork, canDeleteNetwork, canStopNetwork, canRestartNetwork, canViewLogs } = req.body;

    const isAuditor = targetUser.role === 'auditor';

    if (canCreateNetwork !== undefined) {
      targetUser.permissions.canCreateNetwork = isAuditor ? false : Boolean(canCreateNetwork);
    }
    if (canDeleteNetwork !== undefined) {
      targetUser.permissions.canDeleteNetwork = isAuditor ? false : Boolean(canDeleteNetwork);
    }
    if (canStopNetwork !== undefined) targetUser.permissions.canStopNetwork = Boolean(canStopNetwork);
    if (canRestartNetwork !== undefined) targetUser.permissions.canRestartNetwork = Boolean(canRestartNetwork);
    if (canViewLogs !== undefined) targetUser.permissions.canViewLogs = Boolean(canViewLogs);

    await targetUser.save();

    return res.json({
      success: true,
      message: 'Permissions updated successfully',
      permissions: targetUser.permissions
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * POST /team/:id/revoke
 * Tier 2 Workspace Owner immediately revokes access for a Tier 3 collaborator
 */
router.post('/team/:id/revoke', authenticate, requireTier('tier2_owner'), async (req, res) => {
  try {
    const targetUser = await User.findById(req.params.id);
    if (!targetUser) {
      return res.status(404).json({ success: false, error: 'User not found.' });
    }

    if (!ownsWorkspaceMember(req.user, targetUser)) {
      return res.status(403).json({ success: false, error: 'Forbidden: Cannot revoke members of another workspace.' });
    }

    if (targetUser.tier === 'tier1_admin' || targetUser.tier === 'tier2_owner') {
      return res.status(400).json({ success: false, error: 'Cannot revoke a workspace owner.' });
    }

    targetUser.membershipStatus = 'revoked';
    targetUser.permissions.canCreateNetwork = false;
    targetUser.permissions.canDeleteNetwork = false;
    targetUser.permissions.canStopNetwork = false;
    targetUser.permissions.canRestartNetwork = false;
    await targetUser.save();

    return res.json({
      success: true,
      message: `Access for ${targetUser.email} has been revoked immediately.`,
      membershipStatus: 'revoked'
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * POST /team/:id/restore
 * Tier 2 Workspace Owner restores an active state for a revoked collaborator
 */
router.post('/team/:id/restore', authenticate, requireTier('tier2_owner'), async (req, res) => {
  try {
    const targetUser = await User.findById(req.params.id);
    if (!targetUser) {
      return res.status(404).json({ success: false, error: 'User not found.' });
    }

    if (!ownsWorkspaceMember(req.user, targetUser)) {
      return res.status(403).json({ success: false, error: 'Forbidden: Cannot restore members of another workspace.' });
    }

    targetUser.membershipStatus = 'active';
    await targetUser.save();

    return res.json({
      success: true,
      message: `Access for ${targetUser.email} has been restored.`,
      membershipStatus: 'active'
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * POST /link-wallet/nonce
 * Generates a one-time SIWE nonce for linking a wallet to the authenticated account
 */
router.post('/link-wallet/nonce', authenticate, async (req, res) => {
  try {
    const { walletAddress } = req.body || {};
    if (walletAddress !== undefined) {
      if (typeof walletAddress !== 'string' || !ethers.isAddress(walletAddress)) {
        return res.status(400).json({ success: false, error: 'A valid wallet address is required.' });
      }
      const normalizedAddress = walletAddress.trim().toLowerCase();
      const existingWallet = await User.findOne({
        walletAddress: normalizedAddress,
        _id: { $ne: req.user.id }
      }).select('_id');
      if (existingWallet) {
        return res.status(409).json({
          success: false,
          error: 'This wallet address is already linked to another user account.'
        });
      }
    }

    const user = await User.findById(req.user.id);
    if (!user) {
      return res.status(404).json({ success: false, error: 'User not found.' });
    }

    const nonce = user.generateNonce();
    await user.save();
    return res.json({ success: true, nonce });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * POST /link-wallet
 * Binds a wallet after the authenticated user proves ownership with SIWE
 */
router.post('/link-wallet', authenticate, async (req, res) => {
  try {
    const { walletAddress, message, signature } = req.body;
    if (!walletAddress || !ethers.isAddress(walletAddress) ||
        typeof message !== 'string' || !message ||
        typeof signature !== 'string' || !signature) {
      return res.status(400).json({
        success: false,
        error: 'A valid wallet address, SIWE message, and signature are required.'
      });
    }

    const user = await User.findById(req.user.id);
    if (!user) {
      return res.status(404).json({ success: false, error: 'User not found.' });
    }
    if (!user.nonce || !user.nonceExpiresAt || user.nonceExpiresAt.getTime() < Date.now()) {
      return res.status(401).json({ success: false, error: 'Invalid or expired wallet-link challenge.' });
    }

    const normalizedAddress = walletAddress.trim().toLowerCase();
    const existing = await User.findOne({
      walletAddress: normalizedAddress,
      _id: { $ne: req.user.id }
    }).select('_id');
    if (existing) {
      return res.status(409).json({
        success: false,
        error: 'This wallet address is already linked to another user account.'
      });
    }

    const configuredOrigin = req.get('origin') || process.env.SIWE_ORIGIN;
    let origin;
    try {
      origin = new URL(configuredOrigin).origin;
    } catch {
      return res.status(401).json({ success: false, error: 'A trusted SIWE Origin header is required.' });
    }

    try {
      const siwe = new SiweMessage(message);
      const verified = await siwe.verify({
        signature,
        domain: new URL(origin).host,
        nonce: user.nonce
      });
      if (!verified?.success ||
          siwe.address.toLowerCase() !== normalizedAddress ||
          siwe.uri !== origin) {
        throw new Error('Wallet signature verification failed.');
      }
    } catch (err) {
      return res.status(401).json({ success: false, error: err.message });
    }

    user.walletAddress = normalizedAddress;
    user.generateNonce();
    await user.save();

    return res.json({
      success: true,
      message: 'Wallet address linked successfully. You can now also sign in with your Web3 wallet.',
      walletAddress: normalizedAddress
    });
  } catch (err) {
    if (err?.code === 11000 && err?.keyPattern?.walletAddress) {
      return res.status(409).json({
        success: false,
        error: 'This wallet address is already linked to another user account.'
      });
    }
    return res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
