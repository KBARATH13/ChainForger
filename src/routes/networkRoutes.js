const express = require('express');
const router = express.Router();
const networkManager = require('../services/networkManager');
const { authenticate, requireRole, requirePermission } = require('../middleware/auth');
const { verifyWorkspaceUser, canAccessWorkspaceNetwork } = require('../middleware/workspaceAccess');
const NetworkState = require('../models/NetworkState');
const RpcGatewaySession = require('../models/RpcGatewaySession');
const { randomBytes } = require('crypto');
const { ethers } = require('ethers');
const { hashGatewayToken } = require('../middleware/rpcSessionAuth');

router.use(authenticate, (req, res, next) => verifyWorkspaceUser(req, res, next));

const withGatewayUrl = (req, network) => {
  const base = process.env.PUBLIC_GATEWAY_URL || `${req.protocol}://${req.get('host')}`;
  const gatewayUrl = new URL(`/api/gateway/${encodeURIComponent(network.networkId)}`, base).toString();
  return { ...network, gatewayUrl, rpcUrl: gatewayUrl };
};

const getAccessibleNetwork = async (req, res, networkId) => {
  try {
    const network = await networkManager.getNetworkForAccess(networkId);
    if (canAccessWorkspaceNetwork(req.user, network)) return network;
    res.status(404).json({ success: false, error: `Network "${networkId}" not found.` });
  } catch (err) {
    console.error('[Network Access] Could not verify ownership:', err.message);
    res.status(503).json({ success: false, error: 'Unable to verify network ownership.' });
  }
  return null;
};

const gatewayBaseUrl = (req) =>
  process.env.PUBLIC_GATEWAY_URL || `${req.protocol}://${req.get('host')}`;

router.post('/:networkId/wallet-session', async (req, res) => {
  const network = await getAccessibleNetwork(req, res, req.params.networkId);
  if (!network) return;
  if (network.status !== 'running') {
    return res.status(503).json({
      success: false,
      error: `Network "${network.networkId}" is not running.`
    });
  }
  const conflictingNetwork = networkManager.getActiveNetworks().find((candidate) =>
    candidate.networkId !== network.networkId &&
    Number(candidate.chainId) === Number(network.chainId) &&
    ['running', 'starting', 'stopped'].includes(candidate.status)
  );
  if (conflictingNetwork) {
    return res.status(409).json({
      success: false,
      error: `Chain ID ${network.chainId} is shared by "${network.networkId}" and "${conflictingNetwork.networkId}". MetaMask cannot distinguish these networks. Reconnect after redeploying one network with a unique chain ID.`
    });
  }
  if (!req.user.workspaceOwnerId) {
    return res.status(403).json({ success: false, error: 'A workspace membership is required.' });
  }
  if (!req.user.walletAddress) {
    return res.status(409).json({
      success: false,
      error: 'Connect a wallet in your Profile before using MetaMask with this workspace.'
    });
  }
  const selectedWalletAddress = typeof req.body?.walletAddress === 'string'
    ? req.body.walletAddress.toLowerCase()
    : '';
  if (!ethers.isAddress(selectedWalletAddress) ||
      selectedWalletAddress !== req.user.walletAddress.toLowerCase()) {
    return res.status(403).json({
      success: false,
      error: 'The selected MetaMask account does not match the wallet linked to your ChainForger profile. Select your linked account or connect that wallet from Profile.'
    });
  }

  try {
    const previousSessionId = typeof req.body?.previousSessionId === 'string'
      ? req.body.previousSessionId
      : null;
    const baseUrl = new URL(gatewayBaseUrl(req));
    if (baseUrl.protocol !== 'https:' &&
        !['localhost', '127.0.0.1', '::1', '[::1]'].includes(baseUrl.hostname)) {
      return res.status(503).json({
        success: false,
        error: 'A remote MetaMask gateway requires an HTTPS PUBLIC_GATEWAY_URL.'
      });
    }
    await RpcGatewaySession.updateMany(
      {
        userId: req.user.id,
        workspaceOwnerId: req.user.workspaceOwnerId,
        networkId: { $ne: network.networkId },
        revokedAt: null
      },
      { $set: { revokedAt: new Date() } }
    );
    const extendedExpiry = new Date(Date.now() + 15 * 60 * 1000);
    let session = null;
    if (previousSessionId) {
      session = await RpcGatewaySession.findOneAndUpdate(
        {
          _id: previousSessionId,
          userId: req.user.id,
          workspaceOwnerId: req.user.workspaceOwnerId,
          networkId: network.networkId
        },
        {
          $set: {
            revokedAt: null,
            expiresAt: extendedExpiry,
            lastUsedAt: new Date()
          }
        },
        { returnDocument: 'after' }
      );
    }

    let rpcUrl = null;
    let expiresAt = session?.expiresAt;
    if (!session) {
      const rawToken = `cfg_rpc_${randomBytes(32).toString('hex')}`;
      expiresAt = extendedExpiry;
      session = await RpcGatewaySession.create({
        tokenHash: hashGatewayToken(rawToken),
        userId: req.user.id,
        workspaceOwnerId: req.user.workspaceOwnerId,
        networkId: network.networkId,
        role: req.user.role,
        expiresAt
      });
      rpcUrl = new URL(
        `/api/gateway/${encodeURIComponent(network.networkId)}`,
        baseUrl
      );
      rpcUrl.searchParams.set('gatewayToken', rawToken);
    }

    return res.status(201).json({
      success: true,
      session: {
        id: String(session._id),
        reused: Boolean(rpcUrl === null),
        expiresAt: new Date(expiresAt).toISOString(),
        rpcUrl: rpcUrl?.toString() || null,
        chainId: network.chainId,
        chainIdHex: `0x${BigInt(network.chainId).toString(16)}`,
        networkName: `ChainForger ${network.templateCategory} ${network.networkId}`,
        nativeCurrency: {
          name: network.nativeCurrency?.name || 'ChainForger Ether',
          symbol: network.nativeCurrency?.symbol || 'CFE',
          decimals: 18
        }
      }
    });
  } catch (err) {
    console.error('[MetaMask Gateway] Could not create gateway grant:', err.message);
    return res.status(503).json({
      success: false,
      error: 'Unable to create a MetaMask gateway grant.'
    });
  }
});

router.delete('/wallet-session/:sessionId', async (req, res) => {
  try {
    await RpcGatewaySession.updateOne(
      { _id: req.params.sessionId, userId: req.user.id, revokedAt: null },
      { $set: { revokedAt: new Date() } }
    );
    return res.json({ success: true, message: 'MetaMask gateway access disconnected.' });
  } catch (err) {
    console.error('[MetaMask Gateway] Could not revoke gateway grant:', err.message);
    return res.status(503).json({ success: false, error: 'Unable to disconnect gateway access.' });
  }
});

/**
 * GET /api/networks/quota
 * Returns real-time quota usage and remaining allowance for the authenticated user
 */
router.get('/quota', async (req, res) => {
  try {
    await networkManager.syncWithInfrastructure();
    await networkManager.resolveWorkspaceOwners();
    const quota = networkManager.getUserQuota(req.user);
    return res.json({
      success: true,
      quota
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * POST /api/networks/deploy
 */
router.post('/deploy', requireRole('developer'), requirePermission('canCreateNetwork'), async (req, res) => {
  try {
    const {
      networkId,
      deploymentMethod,
      templateCategory,
      type,
      consensus,
      port,
      chainId,
      blockTime,
      statePath,
      participantCount,
      validatorSignerCount,
      validatorNodes,
      privateStateEncryption,
      strictWhitelist,
      hybridMode,
      nativeCurrency,
      tokenSettings,
      nftSettings,
      gasParameters,
      interopRules,
      dockerImage,
      auditVaultAddress
    } = req.body;

    if (!networkId) {
      return res.status(400).json({
        success: false,
        error: 'Field "networkId" is required.'
      });
    }

    const network = await networkManager.deployNetwork({
      networkId,
      deploymentMethod: deploymentMethod === 'quick' ? 'quick' : 'advanced',
      templateCategory: templateCategory || 'public',
      type: type || undefined,
      consensus,
      port: port !== undefined ? Number(port) : undefined,
      chainId: chainId !== undefined ? Number(chainId) : undefined,
      blockTime: blockTime !== undefined ? Number(blockTime) : undefined,
      statePath,
      participantCount: participantCount !== undefined ? Number(participantCount) : undefined,
      validatorSignerCount: validatorSignerCount !== undefined
        ? Number(validatorSignerCount)
        : undefined,
      validatorNodes: validatorNodes || [],
      privateStateEncryption,
      strictWhitelist,
      hybridMode,
      nativeCurrency,
      tokenSettings: tokenSettings || {},
      nftSettings: nftSettings || {},
      gasParameters: gasParameters || {},
      interopRules: interopRules || {},
      dockerImage,
      user: req.user,
      auditVaultAddress
    });

    return res.status(201).json({
      success: true,
      message: `Network "${networkId}" initialized and running for ${req.user.companyName}.`,
      network: withGatewayUrl(req, network)
    });
  } catch (err) {
    console.error('[Deploy Network Error]', err.message);
    const isQuota = err.statusCode === 403 || (typeof err.code === 'string' && err.code.includes('QUOTA')) || err.message.toLowerCase().includes('quota');
    const isConflict = err.code === 'QUICK_DEPLOYMENT_ACTIVE' || err.message.includes('already assigned') ||
      err.message.includes('already active') || err.message.includes('already exists');
    const isBadRequest = err.statusCode === 400 || err.message.includes('required') || err.message.includes('Unsupported network type');
    const statusCode = isQuota ? 403 : isConflict ? 409 : isBadRequest ? 400 : 500;
    return res.status(statusCode).json({
      success: false,
      error: err.message || 'Internal Server Error during deployment'
    });
  }
});

/**
 * POST /api/networks/:networkId/stop or /api/networks/stop
 */
const stopHandler = async (req, res) => {
  try {
    const networkId = req.params.networkId || req.body.networkId;
    if (!networkId) {
      return res.status(400).json({ success: false, error: 'networkId is required.' });
    }
    if (!await getAccessibleNetwork(req, res, networkId)) return;
    const result = await networkManager.stopNetwork(networkId);
    return res.json({ success: true, ...result });
  } catch (err) {
    return res.status(err.message.includes('not found') ? 404 : 500).json({
      success: false,
      error: err.message
    });
  }
};

router.post('/:networkId/stop', requireRole('developer'), requirePermission('canStopNetwork'), stopHandler);
router.post('/stop', requireRole('developer'), requirePermission('canStopNetwork'), stopHandler);

router.post('/:networkId/restart', requireRole('developer'), requirePermission('canRestartNetwork'), async (req, res) => {
  const { networkId } = req.params;
  if (!await getAccessibleNetwork(req, res, networkId)) return;
  try {
    const network = await networkManager.restartNetwork(networkId);
    return res.json({ success: true, network: withGatewayUrl(req, network) });
  } catch (err) {
    const status = err.message.includes('not found') ? 404 :
      err.message.includes('still starting') ? 409 : 500;
    return res.status(status).json({ success: false, error: err.message });
  }
});

router.delete('/:networkId', requireRole('developer'), requirePermission('canDeleteNetwork'), async (req, res) => {
  const { networkId } = req.params;
  if (!await getAccessibleNetwork(req, res, networkId)) return;
  try {
    const result = await networkManager.deleteNetwork(networkId);
    await RpcGatewaySession.updateMany(
      { networkId, revokedAt: null },
      { $set: { revokedAt: new Date() } }
    );
    return res.json({ success: true, ...result });
  } catch (err) {
    const status = err.message.includes('not found') ? 404 :
      err.message.includes('currently being deployed or repaired') ? 409 : 500;
    return res.status(status).json({ success: false, error: err.message });
  }
});

/**
 * GET /api/networks (and /active)
 */
const listNetworksHandler = async (req, res) => {
  try {
    await networkManager.syncWithInfrastructure();

    if (req.user.role !== 'admin') await networkManager.resolveWorkspaceOwners();
    const all = networkManager.getActiveNetworks()
      .filter((network) => canAccessWorkspaceNetwork(req.user, network));

    const active = req.query.status === 'all'
      ? all
      : all.filter((n) => n.status === 'running' || n.status === 'starting');

    return res.json({
      success: true,
      count: active.length,
      organization: req.user.companyName,
      networks: active.map((network) => withGatewayUrl(req, network))
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
};

router.get('/', listNetworksHandler);
router.get('/active', listNetworksHandler);

/**
 * GET /api/networks/:networkId
 */
router.get('/:networkId', async (req, res) => {
  const { networkId } = req.params;
  const network = await getAccessibleNetwork(req, res, networkId);
  if (!network) return;

  return res.json({ success: true, network: withGatewayUrl(req, network) });
});

/**
 * GET /api/networks/:networkId/logs
 */
router.get('/:networkId/logs', requirePermission('canViewLogs'), async (req, res) => {
  const { networkId } = req.params;
  if (!await getAccessibleNetwork(req, res, networkId)) return;
  const logs = networkManager.getNetworkLogs(networkId);

  if (!logs) {
    return res.status(404).json({ success: false, error: `Network "${networkId}" not found.` });
  }

  return res.json({ success: true, networkId, logs });
});

router.get('/:networkId/state', async (req, res) => {
  const { networkId } = req.params;
  if (!await getAccessibleNetwork(req, res, networkId)) return;
  const limit = req.query.limit === undefined ? 50 : Number(req.query.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) {
    return res.status(400).json({ success: false, error: 'limit must be an integer between 1 and 500.' });
  }
  try {
    const records = await NetworkState.find({ networkId })
      .sort({ blockNumber: -1, logIndex: -1 }).limit(limit);
    return res.json({ success: true, networkId, records });
  } catch (err) {
    console.error(`[Network State] Could not query "${networkId}":`, err.message);
    return res.status(503).json({ success: false, error: 'Unable to retrieve network state.' });
  }
});

module.exports = router;
