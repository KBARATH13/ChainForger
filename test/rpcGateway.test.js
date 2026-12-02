const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'rpc-gateway-test-secret';
const User = require('../src/models/User');
const manager = require('../src/services/networkManager');
const RpcGatewaySession = require('../src/models/RpcGatewaySession');
const { hashGatewayToken } = require('../src/middleware/rpcSessionAuth');
const gatewayRoutes = require('../src/routes/rpcRoutes');
const networkRoutes = require('../src/routes/networkRoutes');

test('authenticated gateway forwards requests and advertises the public URL', async (t) => {
  const upstream = express();
  upstream.use(express.json());
  let upstreamRequests = 0;
  upstream.post('/', (req, res) => {
    upstreamRequests += 1;
    if (req.body.method === 'eth_getBlockByHash') return res.status(204).end();
    return res.json(req.body);
  });
  const upstreamServer = upstream.listen(0, '127.0.0.1');
  await new Promise((resolve) => upstreamServer.once('listening', resolve));

  const network = {
    networkId: 'gateway-test', companyName: 'Test Org', workspaceOwnerId: 'test-owner', type: 'anvil',
    status: 'running', port: upstreamServer.address().port, chainId: 31337,
    directRpcUrl: `http://127.0.0.1:${upstreamServer.address().port}`
  };
  const originals = {
    findById: User.findById,
    findOne: User.findOne,
    getNetwork: manager.getNetwork,
    getActiveNetworks: manager.getActiveNetworks,
    syncWithInfrastructure: manager.syncWithInfrastructure,
    deployNetwork: manager.deployNetwork,
    stopNetwork: manager.stopNetwork,
    restartNetwork: manager.restartNetwork,
    publicUrl: process.env.PUBLIC_GATEWAY_URL,
    sessionFindOne: RpcGatewaySession.findOne,
    sessionUpdateOne: RpcGatewaySession.updateOne,
    sessionUpdateMany: RpcGatewaySession.updateMany,
    sessionFindOneAndUpdate: RpcGatewaySession.findOneAndUpdate,
    sessionCreate: RpcGatewaySession.create
  };
  let liveUser = {
    _id: 'test-owner', role: 'developer', tier: 'tier2_owner',
    companyName: 'Test Org', membershipStatus: 'active',
    walletAddress: '0x1111111111111111111111111111111111111111'
  };
  let apiKey = `cfg_live_${'a'.repeat(48)}`;
  let sessionToken;
  let sessionRevoked = false;
  let revokedBeforeCreate = false;
  RpcGatewaySession.create = async (record) => {
    assert.equal(revokedBeforeCreate, true);
    return {
      _id: 'rpc-session-1',
      ...record
    };
  };
  RpcGatewaySession.findOne = async (query) => {
    if (!sessionToken || query.tokenHash !== hashGatewayToken(sessionToken) ||
        sessionRevoked || query.networkId !== network.networkId) {
      return null;
    }
    return {
      _id: 'rpc-session-1',
      userId: 'test-owner',
      workspaceOwnerId: 'test-owner',
      networkId: network.networkId,
      expiresAt: new Date(Date.now() + 60000)
    };
  };
  RpcGatewaySession.updateOne = async (query, update) => {
    if (update.$set.revokedAt) sessionRevoked = true;
    return { matchedCount: sessionToken ? 1 : 0 };
  };
  RpcGatewaySession.updateMany = async (query, update) => {
    if (query.userId === 'test-owner' &&
        query.workspaceOwnerId === 'test-owner' &&
        query.networkId?.$ne === network.networkId &&
        query.revokedAt === null &&
        update.$set.revokedAt) {
      revokedBeforeCreate = true;
    }
    return { modifiedCount: 1 };
  };
  RpcGatewaySession.findOneAndUpdate = async (query, update) => {
    if (query._id === 'reusable-session') {
      assert.equal(query.userId, 'test-owner');
      assert.equal(query.workspaceOwnerId, 'test-owner');
      assert.ok(update.$set.expiresAt instanceof Date);
      return {
        _id: query._id,
        expiresAt: update.$set.expiresAt
      };
    }
    return null;
  };
  User.findById = () => ({ select: async () => liveUser });
  User.findOne = (query) => ({ select: async () => query.apiKey === apiKey ? liveUser : null });
  manager.getNetwork = (id) => id === network.networkId ? network : null;
  manager.getActiveNetworks = () => [network];
  manager.syncWithInfrastructure = async () => {};
  let deployOptions;
  manager.deployNetwork = async (options) => {
    deployOptions = options;
    return network;
  };
  let lifecycleCalls = 0;
  manager.stopNetwork = async () => { lifecycleCalls += 1; return { status: 'stopped' }; };
  manager.restartNetwork = async () => { lifecycleCalls += 1; return network; };
  process.env.PUBLIC_GATEWAY_URL = 'https://chain.example.test';

  const app = express();
  app.use(express.json());
  app.use('/api/gateway', gatewayRoutes);
  app.use('/api/rpc', gatewayRoutes);
  app.use('/api/networks', networkRoutes);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(async () => {
    User.findById = originals.findById;
    User.findOne = originals.findOne;
    manager.getNetwork = originals.getNetwork;
    manager.getActiveNetworks = originals.getActiveNetworks;
    manager.syncWithInfrastructure = originals.syncWithInfrastructure;
    manager.deployNetwork = originals.deployNetwork;
    manager.stopNetwork = originals.stopNetwork;
    manager.restartNetwork = originals.restartNetwork;
    RpcGatewaySession.findOne = originals.sessionFindOne;
    RpcGatewaySession.updateOne = originals.sessionUpdateOne;
    RpcGatewaySession.updateMany = originals.sessionUpdateMany;
    RpcGatewaySession.findOneAndUpdate = originals.sessionFindOneAndUpdate;
    RpcGatewaySession.create = originals.sessionCreate;
    if (originals.publicUrl === undefined) delete process.env.PUBLIC_GATEWAY_URL;
    else process.env.PUBLIC_GATEWAY_URL = originals.publicUrl;
    await Promise.all([
      new Promise((resolve) => server.close(resolve)),
      new Promise((resolve) => upstreamServer.close(resolve))
    ]);
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const token = jwt.sign({
    id: 'test-owner', role: 'developer', tier: 'tier2_owner', companyName: 'Test Org'
  }, process.env.JWT_SECRET);
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };
  const payload = { jsonrpc: '2.0', id: 7, method: 'eth_chainId', params: [] };
  const request = (url, body = payload, requestHeaders = headers) =>
    fetch(`${base}${url}`, { method: 'POST', headers: requestHeaders, body: JSON.stringify(body) });

  assert.equal((await request('/api/gateway/gateway-test', payload, { 'Content-Type': 'application/json' })).status, 401);
  const forwarded = await request('/api/gateway/gateway-test');
  assert.equal(forwarded.status, 200);
  assert.deepEqual(await forwarded.json(), payload);
  const batch = [payload, { ...payload, id: 8, method: 'eth_blockNumber' }];
  assert.deepEqual(await (await request('/api/rpc/gateway-test', batch)).json(), batch);
  assert.equal((await request('/api/gateway/gateway-test', { jsonrpc: '2.0', method: 'eth_getBlockByHash' })).status, 204);
  const keyHeaders = { 'Content-Type': 'application/json', 'x-api-key': apiKey };
  assert.equal((await request('/api/gateway/gateway-test', payload, keyHeaders)).status, 200);
  assert.equal((await request('/api/gateway/gateway-test', payload, {
    'Content-Type': 'application/json', 'x-api-key': `cfg_live_${'b'.repeat(48)}`
  })).status, 401);
  apiKey = `cfg_live_${'c'.repeat(48)}`;
  assert.equal((await request('/api/gateway/gateway-test', payload, keyHeaders)).status, 401);
  keyHeaders['x-api-key'] = apiKey;

  const mismatchedWalletResponse = await fetch(`${base}/api/networks/gateway-test/wallet-session`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ walletAddress: '0x2222222222222222222222222222222222222222' })
  });
  assert.equal(mismatchedWalletResponse.status, 403);

  liveUser = { ...liveUser, walletAddress: null };
  const unlinkedWalletResponse = await fetch(`${base}/api/networks/gateway-test/wallet-session`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ walletAddress: '0x1111111111111111111111111111111111111111' })
  });
  assert.equal(unlinkedWalletResponse.status, 409);
  liveUser = {
    ...liveUser,
    walletAddress: '0x1111111111111111111111111111111111111111'
  };

  const grantResponse = await fetch(`${base}/api/networks/gateway-test/wallet-session`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ walletAddress: liveUser.walletAddress })
  });
  assert.equal(grantResponse.status, 201);
  const grant = (await grantResponse.json()).session;
  assert.deepEqual(grant.nativeCurrency, {
    name: 'ChainForger Ether',
    symbol: 'CFE',
    decimals: 18
  });
  sessionToken = new URL(grant.rpcUrl).searchParams.get('gatewayToken');
  assert.match(sessionToken, /^cfg_rpc_[a-f0-9]{64}$/);
  const reusedGrantResponse = await fetch(`${base}/api/networks/gateway-test/wallet-session`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      previousSessionId: 'reusable-session',
      walletAddress: liveUser.walletAddress
    })
  });
  assert.equal(reusedGrantResponse.status, 201);
  const reusedGrant = (await reusedGrantResponse.json()).session;
  assert.equal(reusedGrant.id, 'reusable-session');
  assert.equal(reusedGrant.reused, true);
  assert.equal(reusedGrant.rpcUrl, null);
  const grantForwarded = await fetch(
    `${base}/api/gateway/gateway-test?gatewayToken=${sessionToken}`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }
  );
  assert.equal(
    grantForwarded.status,
    200,
    JSON.stringify(await grantForwarded.clone().json())
  );
  sessionRevoked = true;
  assert.equal((await fetch(
    `${base}/api/gateway/gateway-test?gatewayToken=${sessionToken}`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }
  )).status, 401);
  sessionRevoked = false;
  assert.equal((await fetch(`${base}/api/networks/wallet-session/rpc-session-1`, {
    method: 'DELETE',
    headers
  })).status, 200);
  assert.equal(sessionRevoked, true);
  assert.equal((await fetch(`${base}/api/networks/wallet-session/rpc-session-1`, {
    method: 'DELETE',
    headers
  })).status, 200);
  sessionRevoked = false;
  const write = { ...payload, method: 'eth_sendRawTransaction' };
  const adminWrite = { ...payload, method: 'anvil_setBalance' };
  liveUser = { ...liveUser, tier: 'tier3_member', workspaceOwnerId: 'test-owner' };
  assert.equal((await request('/api/gateway/gateway-test', write, keyHeaders)).status, 200);
  assert.equal((await request('/api/gateway/gateway-test', adminWrite)).status, 200);
  liveUser = { ...liveUser, role: 'auditor' };
  assert.equal((await request('/api/gateway/gateway-test', payload, keyHeaders)).status, 200);
  assert.equal((await request('/api/gateway/gateway-test', write, keyHeaders)).status, 403);
  assert.equal((await request('/api/gateway/gateway-test', adminWrite)).status, 403);
  const beforeDeniedBatch = upstreamRequests;
  assert.equal((await request('/api/gateway/gateway-test', [payload, write], keyHeaders)).status, 403);
  assert.equal(upstreamRequests, beforeDeniedBatch);
  assert.equal((await request('/api/gateway/gateway-test', { ...payload, method: 'debug_setHead' })).status, 403);
  assert.equal((await request('/api/gateway/gateway-test', [])).status, 400);
  const memberToken = jwt.sign({
    id: 'test-member', role: 'developer', tier: 'tier3_member', companyName: 'Test Org'
  }, process.env.JWT_SECRET);
  const memberHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${memberToken}` };
  liveUser = { ...liveUser, role: 'developer', tier: 'tier3_member', permissions: { canRestartNetwork: false } };
  assert.equal((await request('/api/networks/gateway-test/stop', {}, memberHeaders)).status, 403);
  assert.equal((await request('/api/networks/gateway-test/restart', {}, memberHeaders)).status, 403);
  assert.equal(lifecycleCalls, 0);
  liveUser = { ...liveUser, permissions: { canRestartNetwork: true } };
  assert.equal((await request('/api/networks/gateway-test/restart', {}, memberHeaders)).status, 200);
  assert.equal(lifecycleCalls, 1);
  liveUser = { ...liveUser, role: 'developer', tier: 'tier2_owner' };
  for (const [url, options] of [
    ['/api/networks', {}],
    ['/api/networks/gateway-test', {}],
    ['/api/networks/deploy', { method: 'POST', body: JSON.stringify({ networkId: network.networkId }) }]
  ]) {
    const response = await fetch(`${base}${url}`, { ...options, headers });
    assert.ok(response.ok);
    const result = await response.json();
    const returned = result.network || result.networks[0];
    assert.equal(returned.gatewayUrl, 'https://chain.example.test/api/gateway/gateway-test');
    assert.equal(returned.rpcUrl, returned.gatewayUrl);
  }
  const suppliedValidators = [{ nodeId: 'validator-1' }];
  manager.deployNetwork = async (options) => {
    deployOptions = options;
    require('../src/services/networkCapabilities').normalizeNetworkOptions(options);
    return network;
  };
  const spoofedRecovery = await fetch(`${base}/api/networks/deploy`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      networkId: 'spoofed-recovery',
      templateCategory: 'private',
      type: 'docker',
      consensus: 'clique',
      reuseExisting: true,
      validatorNodes: suppliedValidators
    })
  });
  assert.equal(spoofedRecovery.status, 400);
  assert.match((await spoofedRecovery.json()).error, /validatorNodes are generated/);
  assert.equal(deployOptions.reuseExisting, undefined);
  assert.deepEqual(deployOptions.validatorNodes, suppliedValidators);
  for (const [suffix, unsupported] of [
    ['consensus', { consensus: 'ibft' }],
    ['encryption', { privateStateEncryption: true }],
    ['whitelist', { strictWhitelist: true }],
    ['fungible-token', { tokenSettings: { enabled: true } }],
    ['non-fungible-token', { nftSettings: { enabled: true } }]
  ]) {
    const response = await fetch(`${base}/api/networks/deploy`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        networkId: `unsupported-${suffix}`,
        templateCategory: 'private',
        type: 'docker',
        consensus: 'clique',
        ...unsupported
      })
    });
    assert.equal(response.status, 400, `${suffix} should be rejected`);
    assert.match((await response.json()).error, /support|available|represented/);
  }
  for (const [suffix, unsupported] of [
    ['arbitrary-quorum', { interopRules: { quorumPercentage: 66 } }],
    ['hybrid-bridge', { hybridMode: 'bridge' }],
    ['hybrid-relay', { hybridMode: 'relay' }],
    ['hybrid-dual', { hybridMode: 'dual' }],
    ['cross-module-interoperability', { interopRules: { crossModulePermissions: true } }],
    ['consortium-fungible-token', { tokenSettings: { enabled: true } }],
    ['consortium-non-fungible-token', { nftSettings: { enabled: true } }]
  ]) {
    const response = await fetch(`${base}/api/networks/deploy`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        networkId: `unsupported-consortium-${suffix}`,
        templateCategory: 'consortium',
        type: 'docker',
        consensus: 'clique',
        participantCount: 1,
        validatorSignerCount: 1,
        ...unsupported
      })
    });
    assert.equal(response.status, 400, `${suffix} should be rejected`);
    assert.match((await response.json()).error, /support|available|represented/);
  }
  liveUser = { ...liveUser, tier: 'tier3_member', workspaceOwnerId: 'other-owner' };
  assert.equal((await request('/api/gateway/gateway-test')).status, 404);
  liveUser = { ...liveUser, workspaceOwnerId: 'test-owner', membershipStatus: 'revoked' };
  assert.equal((await request('/api/gateway/gateway-test')).status, 403);
  assert.equal((await request('/api/gateway/gateway-test', payload, keyHeaders)).status, 403);
  liveUser = { ...liveUser, membershipStatus: 'active' };
  network.status = 'stopped';
  assert.equal((await request('/api/gateway/gateway-test')).status, 503);
  network.status = 'running';
  User.findById = () => ({ select: async () => { throw new Error('test database unavailable'); } });
  assert.equal((await request('/api/gateway/gateway-test')).status, 503);
  User.findOne = () => ({ select: async () => { throw new Error('test database unavailable'); } });
  assert.equal((await request('/api/gateway/gateway-test', payload, keyHeaders)).status, 503);
});
