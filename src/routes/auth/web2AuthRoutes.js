const express = require('express');
const router = express.Router();
const { ethers } = require('ethers');
const User = require('../../models/User');
const { generateToken } = require('../../utils/token');
const getUserTier = require('../../utils/userTier');

const normalizeCompanyName = (name) => name.trim().replace(/\s+/g, ' ');
const isValidEmail = (email) =>
  typeof email === 'string' &&
  email.trim().length <= 254 &&
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const findCompany = (companyName) =>
  User.findOne({ companyName: new RegExp(`^${escapeRegex(companyName)}$`, 'i') });
const isDuplicateCompanyName = (err) =>
  err?.code === 11000 && err.keyPattern?.companyNameKey === 1;

/**
 * POST /api/auth/register
 * Standard Web2 email & password registration
 */
router.post('/register', async (req, res) => {
  try {
    const { email, password, companyName, walletAddress, workspaceType, inviteCode } = req.body;
    const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    const normalizedCompanyName = typeof companyName === 'string'
      ? normalizeCompanyName(companyName)
      : '';

    if (!isValidEmail(email)) {
      return res.status(400).json({ success: false, error: 'A valid email address is required.' });
    }
    if (typeof password !== 'string' || password.trim().length === 0 ||
        password.length < 6 || password.length > 128) {
      return res.status(400).json({
        success: false,
        error: 'Password must be 6 to 128 characters and cannot be blank.'
      });
    }
    if (!normalizedCompanyName || normalizedCompanyName.length > 100) {
      return res.status(400).json({
        success: false,
        error: 'Company/individual name is required and must be 100 characters or fewer.'
      });
    }

    const existingUser = await User.findOne({ email: normalizedEmail }).select('+password');
    if (existingUser) {
      // If user was pre-invited as Tier 3 member of this workspace, activate their account and set password!
      if (existingUser.tier === 'tier3_member' && existingUser.companyNameKey === normalizedCompanyName.toLowerCase()) {
        existingUser.password = password;
        existingUser.membershipStatus = 'active';
        if (walletAddress && !existingUser.walletAddress && ethers.isAddress(walletAddress)) {
          existingUser.walletAddress = walletAddress.toLowerCase();
        }
        await existingUser.save();
        const token = generateToken(existingUser);
        return res.status(200).json({
          success: true,
          message: `Welcome to ${existingUser.companyName}! Your invited account is activated.`,
          token,
          user: {
            id: existingUser._id,
            email: existingUser.email,
            companyName: existingUser.companyName,
            walletAddress: existingUser.walletAddress,
            role: existingUser.role,
            tier: existingUser.tier,
            workspaceType: existingUser.workspaceType,
            membershipStatus: existingUser.membershipStatus,
            permissions: existingUser.permissions,
            apiKey: existingUser.apiKey
          }
        });
      }

      return res.status(400).json({
        success: false,
        error: 'A user with this email address already exists. Please sign in.'
      });
    }

    const existingCompany = await findCompany(normalizedCompanyName);
    if (existingCompany) {
      const normalizedCode = typeof inviteCode === 'string' ? inviteCode.trim().toUpperCase() : null;
      let code = existingCompany.inviteCode;
      if (!code && (existingCompany.tier === 'tier2_owner' || existingCompany.isOrganizationOwner)) {
        code = existingCompany.generateInviteCode();
        await existingCompany.save();
      }

      // If valid workspace invite code was provided, create collaborator account under this company!
      if (normalizedCode && code && code.toUpperCase() === normalizedCode) {
        if (walletAddress) {
          if (typeof walletAddress !== 'string' || !ethers.isAddress(walletAddress)) {
            return res.status(400).json({ success: false, error: 'A valid public wallet address is required.' });
          }
          const existingWallet = await User.findOne({ walletAddress: walletAddress.toLowerCase() });
          if (existingWallet) {
            return res.status(400).json({
              success: false,
              error: 'This public wallet address is already associated with another account.'
            });
          }
        }

        const newCollaborator = await User.create({
          email: normalizedEmail,
          password,
          companyName: existingCompany.companyName,
          companyNameKey: existingCompany.companyNameKey || normalizedCompanyName.toLowerCase(),
          isOrganizationOwner: false,
          walletAddress: walletAddress ? walletAddress.toLowerCase() : undefined,
          role: 'developer',
          tier: 'tier3_member',
          workspaceType: existingCompany.workspaceType || 'company',
          workspaceOwnerId: existingCompany._id,
          membershipStatus: 'active',
          permissions: {
            canCreateNetwork: false,
            canDeleteNetwork: false,
            canRestartNetwork: true,
            canViewLogs: true
          }
        });

        const token = generateToken(newCollaborator);
        return res.status(201).json({
          success: true,
          message: `Successfully joined ${existingCompany.companyName} as a collaborator!`,
          token,
          user: {
            id: newCollaborator._id,
            email: newCollaborator.email,
            companyName: newCollaborator.companyName,
            walletAddress: newCollaborator.walletAddress,
            role: newCollaborator.role,
            tier: newCollaborator.tier,
            workspaceType: newCollaborator.workspaceType,
            membershipStatus: newCollaborator.membershipStatus,
            permissions: newCollaborator.permissions,
            apiKey: newCollaborator.apiKey
          }
        });
      }

      return res.status(409).json({
        success: false,
        error: `"${normalizedCompanyName}" is an existing workspace. To join it, ask your workspace administrator (${existingCompany.email}) to invite your email or wallet from their Team console, or provide the workspace invite code.`
      });
    }

    if (walletAddress) {
      if (typeof walletAddress !== 'string' || !ethers.isAddress(walletAddress)) {
        return res.status(400).json({ success: false, error: 'A valid public wallet address is required.' });
      }

      const existingWallet = await User.findOne({ walletAddress: walletAddress.toLowerCase() });
      if (existingWallet) {
        return res.status(400).json({
          success: false,
          error: 'This public wallet address is already associated with another account.'
        });
      }
    }

    const user = await User.create({
      email: normalizedEmail,
      password,
      companyName: normalizedCompanyName,
      companyNameKey: normalizedCompanyName.toLowerCase(),
      isOrganizationOwner: true,
      walletAddress: walletAddress ? walletAddress.toLowerCase() : undefined,
      role: 'developer',
      tier: 'tier2_owner',
      workspaceType: workspaceType === 'individual' ? 'individual' : 'company',
      membershipStatus: 'active',
      permissions: {
        canCreateNetwork: true,
        canDeleteNetwork: true,
        canRestartNetwork: true,
        canViewLogs: true
      }
    });

    const token = generateToken(user);

    return res.status(201).json({
      success: true,
      message: 'Registration successful',
      token,
      user: {
        id: user._id,
        email: user.email,
        companyName: user.companyName,
        walletAddress: user.walletAddress,
        role: user.role,
        tier: user.tier,
        workspaceType: user.workspaceType,
        membershipStatus: user.membershipStatus,
        permissions: user.permissions,
        apiKey: user.apiKey
      }
    });
  } catch (err) {
    if (isDuplicateCompanyName(err)) {
      return res.status(409).json({
        success: false,
        error: 'This company name is already registered. Join the existing organization by invitation.'
      });
    }
    console.error('[Auth Error] Register:', err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * POST /api/auth/login
 * Standard Web2 email & password authentication
 */
router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';

    if (!isValidEmail(email) || typeof password !== 'string' || !password) {
      return res.status(400).json({
        success: false,
        error: 'A valid email address and password are required.'
      });
    }

    const user = await User.findOne({ email: normalizedEmail }).select('+password');
    if (!user) {
      return res.status(401).json({ success: false, error: 'Invalid email or password.' });
    }

    if (user.role === 'admin') {
      return res.status(401).json({ success: false, error: 'Admin accounts must sign in with their Web3 wallet.' });
    }

    const isMatch = await user.comparePassword(password);
    if (!isMatch) {
      return res.status(401).json({ success: false, error: 'Invalid email or password.' });
    }

    if (user.membershipStatus === 'revoked') {
      return res.status(403).json({
        success: false,
        error: 'Access Revoked: Your access to this workspace has been revoked by the administrator.'
      });
    }

    const tier = getUserTier(user);
    const isOwner = tier === 'tier2_owner' || user.role === 'admin';
    const permissions = user.permissions || {
      canCreateNetwork: isOwner,
      canDeleteNetwork: isOwner,
      canRestartNetwork: true,
      canViewLogs: true
    };

    const token = generateToken(user);

    return res.json({
      success: true,
      token,
      user: {
        id: user._id,
        email: user.email,
        companyName: user.companyName,
        walletAddress: user.walletAddress,
        role: user.role,
        tier,
        workspaceType: user.workspaceType || 'company',
        membershipStatus: user.membershipStatus || 'active',
        permissions,
        apiKey: user.apiKey
      }
    });
  } catch (err) {
    console.error('[Auth Error] Login:', err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
