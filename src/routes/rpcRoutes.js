const express = require('express');
const router = express.Router();
const networkManager = require('../services/networkManager');
const { authenticate } = require('../middleware/auth');
const { authenticateRpcSession } = require('../middleware/rpcSessionAuth');
const { verifyWorkspaceUser, canAccessWorkspaceNetwork } = require('../middleware/workspaceAccess');

const READ_METHODS = new Set([
  'eth_accounts', 'eth_blockNumber', 'eth_call', 'eth_chainId', 'eth_estimateGas',
  'eth_feeHistory', 'eth_gasPrice', 'eth_getBalance', 'eth_getBlockByHash',
  'eth_getBlockByNumber', 'eth_getBlockTransactionCountByHash',
  'eth_getBlockTransactionCountByNumber', 'eth_getCode', 'eth_getLogs',
  'eth_getStorageAt', 'eth_getTransactionByHash', 'eth_getTransactionByBlockHashAndIndex',
  'eth_getTransactionByBlockNumberAndIndex', 'eth_getTransactionCount',
  'eth_getTransactionReceipt', 'eth_maxPriorityFeePerGas', 'eth_protocolVersion',
  'eth_syncing', 'net_listening', 'net_peerCount', 'net_version', 'web3_clientVersion'
]);

router.use((req, res, next) => {
  if (req.query.gatewayToken) {
    return authenticateRpcSession(req, res, () => verifyWorkspaceUser(req, res, next));
  }
  const apiKey = req.get('x-api-key');
  if (apiKey) {
    if (!/^cfg_live_[a-f0-9]{48}$/.test(apiKey)) {
      return res.status(401).json({ success: false, error: 'Invalid API key.' });
    }
    return verifyWorkspaceUser(req, res, next, apiKey);
  }
  return authenticate(req, res, () => verifyWorkspaceUser(req, res, next));
});

async function getAccessibleNetwork(req) {
  const network = await networkManager.getNetworkForAccess(req.params.networkId);
  return canAccessWorkspaceNetwork(req.user, network) ? network : null;
}

/**
 * GET /api/rpc/:networkId
 * Health check / info for custom RPC clients
 */
router.get('/:networkId', async (req, res) => {
  const { networkId } = req.params;
  let network;
  try {
    network = await getAccessibleNetwork(req);
  } catch (err) {
    console.error('[RPC Gateway] Could not verify network ownership:', err.message);
    return res.status(503).json({ success: false, error: 'Unable to verify network ownership.' });
  }

  if (!network) {
    return res.status(404).json({
      success: false,
      error: `Network "${networkId}" not found.`
    });
  }

  return res.json({
    status: 'online',
    networkId: network.networkId,
    templateCategory: network.templateCategory,
    chainId: network.chainId,
    service: 'ChainForger Virtual RPC Gateway',
    runtimeStatus: network.status
  });
});

/**
 * POST /api/rpc/:networkId
 * JSON-RPC Reverse Proxy & State Forwarder
 */
router.post('/:networkId', async (req, res) => {
  const { networkId } = req.params;
  let network;
  try {
    network = await getAccessibleNetwork(req);
  } catch (err) {
    console.error('[RPC Gateway] Could not verify network ownership:', err.message);
    return res.status(503).json({
      jsonrpc: '2.0', id: req.body?.id ?? null,
      error: { code: -32000, message: 'Unable to verify network ownership.' }
    });
  }

  const reqId = req.body && req.body.id !== undefined ? req.body.id : 1;

  if (!network) {
    return res.status(404).json({
      jsonrpc: '2.0',
      id: reqId,
      error: { code: -32000, message: `Virtual Network "${networkId}" not found.` }
    });
  }

  if (network.status !== 'running') {
    return res.status(503).json({
      jsonrpc: '2.0',
      id: reqId,
      error: { code: -32000, message: `Virtual Network "${networkId}" is currently ${network.status}.` }
    });
  }

  const requests = Array.isArray(req.body) ? req.body : [req.body];
  if (requests.length === 0 || requests.some((item) =>
    !item || typeof item !== 'object' || Array.isArray(item) ||
    item.jsonrpc !== '2.0' || typeof item.method !== 'string'
  )) {
    return res.status(400).json({
      jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid JSON-RPC request.' }
    });
  }

  const canWrite = req.user.role === 'developer' &&
    (req.user.tier === 'tier2_owner' || req.user.tier === 'tier3_member');
  for (const request of requests) {
    const method = request.method;
    const isWrite = method === 'eth_sendRawTransaction' || method === 'eth_sendTransaction' ||
      method.startsWith('anvil_') || method.startsWith('evm_');
    if (!READ_METHODS.has(method) && (!isWrite || !canWrite)) {
      return res.status(403).json({
        jsonrpc: '2.0',
        id: request.id ?? null,
        error: { code: -32000, message: 'RPC method is not permitted.' }
      });
    }
  }

  const targetUrl = network.directRpcUrl;

  try {
    const upstreamRes = await fetch(targetUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req.body),
      signal: AbortSignal.timeout(10000)
    });

    const body = await upstreamRes.text();
    const contentType = upstreamRes.headers.get('content-type');
    if (contentType) res.set('Content-Type', contentType);
    return res.status(upstreamRes.status).send(body);
  } catch (err) {
    console.error(`[RPC Gateway] Could not forward request for "${networkId}":`, err.message);
    return res.status(502).json({
      jsonrpc: '2.0',
      id: reqId,
      error: {
        code: -32603,
        message: 'ChainForger Gateway could not reach the network.'
      }
    });
  }
});

module.exports = router;
