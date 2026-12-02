const express = require('express');
const router = express.Router();
const { ethers } = require('ethers');
const crypto = require('crypto');
const { SiweMessage } = require('siwe');
const User = require('../../models/User');
const { generateToken } = require('../../utils/token');
const getUserTier = require('../../utils/userTier');

const pendingNonces = new Map();
const PENDING_NONCE_TTL_MS = 5 * 60 * 1000;

const normalizeCompanyName = (name) => name.trim().replace(/\s+/g, ' ');
const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const findCompany = (companyName) =>
  User.findOne({ companyName: new RegExp(`^${escapeRegex(companyName)}$`, 'i') });
const isDuplicateCompanyName = (err) =>
  err?.code === 11000 && err.keyPattern?.companyNameKey === 1;

async function verifySignedChallenge(req, message, signature, expectedAddress, expectedNonce) {
  const configuredOrigin = req.get('origin') || process.env.SIWE_ORIGIN;
  if (!configuredOrigin) {
    throw new Error('A trusted SIWE Origin header is required.');
  }
  let origin;
  try {
    origin = new URL(configuredOrigin).origin;
  } catch {
    throw new Error('The SIWE Origin header is invalid.');
  }
  const expectedDomain = new URL(origin).host;
  const siwe = new SiweMessage(message);
  const verified = await siwe.verify({
    signature,
    domain: expectedDomain,
    nonce: expectedNonce
  });
  if (!verified?.success || siwe.address.toLowerCase() !== expectedAddress.toLowerCase()) {
    throw new Error('Cryptographic signature verification failed.');
  }
  if (siwe.uri !== origin) {
    throw new Error('The SIWE URI does not match the requesting origin.');
  }
  const issuedAt = new Date(siwe.issuedAt);
  if (!Number.isFinite(issuedAt.getTime()) ||
      issuedAt.getTime() > Date.now() + 60_000 ||
      issuedAt.getTime() < Date.now() - PENDING_NONCE_TTL_MS) {
    throw new Error('The SIWE challenge is too old or was issued in the future.');
  }
}

/**
 * GET /api/auth/nonce
 * Generates or retrieves SIWE challenge nonce for a wallet address
 */
router.get('/nonce', async (req, res) => {
  try {
    const { address } = req.query;
    if (typeof address !== 'string' || !ethers.isAddress(address)) {
      return res.status(400).json({ success: false, error: 'A valid wallet address is required.' });
    }

    const normalizedAddress = address.toLowerCase();
    const user = await User.findOne({ walletAddress: normalizedAddress });

    let nonce;
    if (user) {
      if (!['active', 'invited'].includes(user.membershipStatus)) {
        return res.status(403).json({ success: false, error: 'Workspace access is not active.' });
      }
      nonce = user.generateNonce();
      await user.save();
    } else {
      nonce = crypto.randomBytes(16).toString('hex');
      pendingNonces.set(normalizedAddress, {
        nonce,
        expiresAt: Date.now() + PENDING_NONCE_TTL_MS
      });
    }
    return res.json({ success: true, address: normalizedAddress, nonce });
  } catch (err) {
    console.error('[Auth Error] getNonce:', err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * POST /api/auth/web3-login & /api/auth/verify-siwe
 * Cryptographic signature verification and session issuance
 */
const web3LoginHandler = async (req, res) => {
  try {
    const { address, message, signature } = req.body;

    if (typeof address !== 'string' || !ethers.isAddress(address) ||
        typeof message !== 'string' || !message ||
        typeof signature !== 'string' || !signature) {
      return res.status(400).json({ success: false, error: 'Address, message, and signature are required.' });
    }

    const normalizedAddress = address.toLowerCase();
    const configuredAdminWallet = process.env.ADMIN_WALLET_ADDRESS;
    if (configuredAdminWallet && !ethers.isAddress(configuredAdminWallet)) {
      console.error('[Auth Error] ADMIN_WALLET_ADDRESS is not a valid Ethereum address.');
      return res.status(500).json({ success: false, error: 'Web3 login is not configured correctly.' });
    }

    const user = await User.findOne({ walletAddress: normalizedAddress });
    const nonceMatch = typeof message === 'string' && message.match(/^Nonce:\s*(\S+)\s*$/m);

    if (user) {
      if (!nonceMatch || nonceMatch[1] !== user.nonce ||
          !user.nonceExpiresAt || user.nonceExpiresAt.getTime() < Date.now()) {
        return res.status(401).json({ success: false, error: 'Invalid or expired SIWE nonce.' });
      }
      try {
        await verifySignedChallenge(req, message, signature, normalizedAddress, user.nonce);
      } catch (err) {
        return res.status(401).json({ success: false, error: err.message });
      }
      if (user.membershipStatus === 'invited') {
        user.membershipStatus = 'active';
      }
      user.generateNonce();
      if (configuredAdminWallet?.toLowerCase() === normalizedAddress) {
        user.role = 'admin';
      } else if (user.role === 'admin') {
        user.role = 'developer';
      }
      await user.save();
    } else {
      const pendingNonce = pendingNonces.get(normalizedAddress);
      if (!nonceMatch || !pendingNonce || pendingNonce.expiresAt < Date.now() ||
          nonceMatch[1] !== pendingNonce.nonce) {
        pendingNonces.delete(normalizedAddress);
        return res.status(401).json({ success: false, error: 'Invalid or expired SIWE nonce.' });
      }
      try {
        await verifySignedChallenge(req, message, signature, normalizedAddress, pendingNonce.nonce);
      } catch (err) {
        pendingNonces.delete(normalizedAddress);
        return res.status(401).json({ success: false, error: err.message });
      }
      pendingNonces.delete(normalizedAddress);
      return res.status(404).json({
        success: false,
        error: 'No account is registered for this wallet. Register the wallet before signing in.'
      });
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
      canStopNetwork: true,
      canRestartNetwork: true,
      canViewLogs: true
    };

    const token = generateToken(user);
    return res.json({
      success: true,
      message: 'SIWE verification successful',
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
    console.error('[Auth Error] web3Login:', err);
    return res.status(500).json({ success: false, error: err.message });
  }
};

/**
 * POST /api/auth/wallet-register
 * Web3 registration binding signed message challenge to organization
 */
const walletRegistrationHandler = async (req, res) => {
  try {
    const { address, message, signature, companyName, workspaceType, inviteCode } = req.body;
    const normalizedCompanyName = typeof companyName === 'string'
      ? normalizeCompanyName(companyName)
      : '';

    if (typeof address !== 'string' || !ethers.isAddress(address) ||
        typeof message !== 'string' || !message ||
        typeof signature !== 'string' || !signature ||
        !normalizedCompanyName || normalizedCompanyName.length > 100) {
      return res.status(400).json({
        success: false,
        error: 'A valid address, message, signature, and company name of at most 100 characters are required.'
      });
    }

    const normalizedAddress = address.toLowerCase();
    const configuredAdminWallet = process.env.ADMIN_WALLET_ADDRESS;
    if (configuredAdminWallet && !ethers.isAddress(configuredAdminWallet)) {
      console.error('[Auth Error] ADMIN_WALLET_ADDRESS is not a valid Ethereum address.');
      return res.status(500).json({ success: false, error: 'Web3 registration is not configured correctly.' });
    }

    const pendingNonce = pendingNonces.get(normalizedAddress);
    const nonceMatch = message.match(/^Nonce:\s*(\S+)\s*$/m);
    if (!nonceMatch || !pendingNonce || pendingNonce.expiresAt < Date.now() ||
        nonceMatch[1] !== pendingNonce.nonce) {
      pendingNonces.delete(normalizedAddress);
      return res.status(401).json({ success: false, error: 'Invalid or expired SIWE nonce.' });
    }
    try {
      await verifySignedChallenge(req, message, signature, normalizedAddress, pendingNonce.nonce);
    } catch (err) {
      pendingNonces.delete(normalizedAddress);
      return res.status(401).json({ success: false, error: err.message });
    }
    pendingNonces.delete(normalizedAddress);

    const existingWallet = await User.findOne({ walletAddress: normalizedAddress });
    if (existingWallet) {
      if (existingWallet.membershipStatus === 'revoked') {
        return res.status(403).json({
          success: false,
          error: 'This wallet account is revoked and cannot be reactivated through registration.'
        });
      }
      // Signature verification proves ownership of a specifically pre-invited wallet.
      if (existingWallet.tier === 'tier3_member' &&
          existingWallet.membershipStatus === 'invited' &&
          existingWallet.companyName.toLowerCase() === normalizedCompanyName.toLowerCase()) {
        existingWallet.membershipStatus = 'active';
        await existingWallet.save();
        const token = generateToken(existingWallet);
        return res.status(200).json({
          success: true,
          message: `Welcome to ${existingWallet.companyName}! Your invited wallet account is activated.`,
          token,
          user: {
            id: existingWallet._id,
            email: existingWallet.email,
            companyName: existingWallet.companyName,
            walletAddress: existingWallet.walletAddress,
            role: existingWallet.role,
            tier: existingWallet.tier,
            workspaceType: existingWallet.workspaceType,
            membershipStatus: existingWallet.membershipStatus,
            permissions: existingWallet.permissions,
            apiKey: existingWallet.apiKey
          }
        });
      }

      return res.status(409).json({
        success: false,
        error: 'This wallet is already registered. Sign in with the wallet instead.'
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

      // If valid invite code provided, create Tier 3 user linked to this company!
      if (normalizedCode && code && code.toUpperCase() === normalizedCode) {
        const newCollaborator = await User.create({
          email: `${normalizedAddress}@chainforger.eth`,
          companyName: existingCompany.companyName,
          companyNameKey: existingCompany.companyNameKey || normalizedCompanyName.toLowerCase(),
          isOrganizationOwner: false,
          walletAddress: normalizedAddress,
          role: 'developer',
          tier: 'tier3_member',
          workspaceType: existingCompany.workspaceType || 'company',
          workspaceOwnerId: existingCompany._id,
          membershipStatus: 'active',
          permissions: {
            canCreateNetwork: false,
            canDeleteNetwork: false,
            canStopNetwork: true,
            canRestartNetwork: true,
            canViewLogs: true
          }
        });

        const token = generateToken(newCollaborator);
        return res.status(201).json({
          success: true,
          message: `Successfully joined ${existingCompany.companyName} via wallet!`,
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
        error: `"${normalizedCompanyName}" is an existing workspace. To join with your wallet, ask the workspace owner to invite your wallet address from their Team console, or enter the workspace invite code.`
      });
    }

    const isAdmin = configuredAdminWallet?.toLowerCase() === normalizedAddress;
    const userRole = isAdmin ? 'admin' : 'developer';
    const userTier = isAdmin ? 'tier1_admin' : 'tier2_owner';
    const resolvedWorkspaceType = workspaceType === 'individual' ? 'individual' : 'company';

    const user = await User.create({
      email: `${normalizedAddress}@chainforger.eth`,
      companyName: normalizedCompanyName,
      companyNameKey: normalizedCompanyName.toLowerCase(),
      isOrganizationOwner: true,
      walletAddress: normalizedAddress,
      role: userRole,
      tier: userTier,
      workspaceType: resolvedWorkspaceType,
      membershipStatus: 'active',
      permissions: {
        canCreateNetwork: true,
        canDeleteNetwork: true,
        canStopNetwork: true,
        canRestartNetwork: true,
        canViewLogs: true
      }
    });

    const token = generateToken(user);
    return res.status(201).json({
      success: true,
      message: 'Wallet registration successful',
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
    console.error('[Auth Error] walletRegistration:', err);
    return res.status(500).json({ success: false, error: err.message });
  }
};

router.post('/web3-login', web3LoginHandler);
router.post('/verify-siwe', web3LoginHandler);
router.post('/wallet-register', walletRegistrationHandler);

module.exports = router;
