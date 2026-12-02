const express = require('express');
const router = express.Router();
const { ethers } = require('ethers');
const indexer = require('../services/indexer');
const networkManager = require('../services/networkManager');
const { authenticate, requireRole, requirePermission } = require('../middleware/auth');
const { verifyWorkspaceUser, canAccessWorkspaceNetwork } = require('../middleware/workspaceAccess');

router.use(authenticate, (req, res, next) => verifyWorkspaceUser(req, res, next));

/**
 * GET /api/audit-logs
 */
router.get('/', requirePermission('canViewLogs'), async (req, res) => {
  try {
    const { networkId, limit } = req.query;
    if (networkId !== undefined && typeof networkId !== 'string') {
      return res.status(400).json({ success: false, error: 'networkId must be a single value.' });
    }
    const parsedLimit = limit === undefined ? 50 : Number.parseInt(limit, 10);
    if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > 500) {
      return res.status(400).json({ success: false, error: 'limit must be an integer between 1 and 500.' });
    }

    let visibleNetworkIds = networkId;
    if (req.user.role !== 'admin') {
      if (networkId) {
        const network = await networkManager.getNetworkForAccess(networkId);
        if (!canAccessWorkspaceNetwork(req.user, network)) {
          return res.status(404).json({ success: false, error: `Network "${networkId}" not found.` });
        }
      } else {
        await networkManager.hydrateFromDatabase();
        await networkManager.resolveWorkspaceOwners();
        visibleNetworkIds = networkManager.getActiveNetworks()
          .filter((network) => canAccessWorkspaceNetwork(req.user, network))
          .map((network) => network.networkId);
      }
    }

    const logs = await indexer.getAuditLogs(visibleNetworkIds, parsedLimit);
    return res.json({ success: true, count: logs.length, logs });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * POST /api/audit-logs/indexer/start
 */
router.post('/indexer/start', requireRole('developer'), async (req, res) => {
  try {
    const { networkId, auditVaultAddress } = req.body;

    if (typeof networkId !== 'string' || !networkId || !ethers.isAddress(auditVaultAddress)) {
      return res.status(400).json({
        success: false,
        error: 'networkId and a valid auditVaultAddress are required.'
      });
    }

    const network = await networkManager.getNetworkForAccess(networkId);
    if (!canAccessWorkspaceNetwork(req.user, network)) {
      return res.status(404).json({ success: false, error: `Network "${networkId}" not found.` });
    }

    await indexer.startIndexing(networkId, network.directRpcUrl, auditVaultAddress);

    return res.json({
      success: true,
      message: `Event indexer started for AuditVault at ${auditVaultAddress}`
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
