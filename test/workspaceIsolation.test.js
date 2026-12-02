const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'workspace-isolation-test-secret';
const User = require('../src/models/User');
const manager = require('../src/services/networkManager');
const indexer = require('../src/services/indexer');
const gatewayRoutes = require('../src/routes/rpcRoutes');
const networkRoutes = require('../src/routes/networkRoutes');
const auditRoutes = require('../src/routes/auditRoutes');

test('network routes isolate workspaces with the same company name and use live membership', async (t) => {
  const users = {
    owner: { _id: 'owner', role: 'developer', tier: 'tier2_owner', companyName: 'Shared Name', membershipStatus: 'active' },
    other: { _id: 'other', role: 'developer', tier: 'tier2_owner', companyName: 'Shared Name', membershipStatus: 'active' },
    member: {
      _id: 'member', role: 'developer', tier: 'tier3_member', companyName: 'Shared Name',
      workspaceOwnerId: 'owner', membershipStatus: 'active', permissions: { canRestartNetwork: true }
    }
  };
  const network = {
    networkId: 'protected-network', companyName: 'Shared Name', workspaceOwnerId: 'owner',
    status: 'running', type: 'anvil', directRpcUrl: 'http://127.0.0.1:1'
  };
  const original = {
    findById: User.findById, findOne: User.findOne, getNetwork: manager.getNetwork,
    getActiveNetworks: manager.getActiveNetworks, sync: manager.syncWithInfrastructure,
    stop: manager.stopNetwork, getAuditLogs: indexer.getAuditLogs
  };
  User.findById = (id) => ({ select: async () => users[id] });
  const otherKey = `cfg_live_${'a'.repeat(48)}`;
  User.findOne = (query) => ({ select: async () => query.apiKey === otherKey ? users.other : null });
  manager.getNetwork = (id) => id === network.networkId ? network : null;
  manager.getActiveNetworks = () => [network];
  manager.syncWithInfrastructure = async () => {};
  let stopCalls = 0;
  manager.stopNetwork = async () => { stopCalls += 1; return { status: 'stopped' }; };
  indexer.getAuditLogs = async (ids) => ids;
  const app = express();
  app.use(express.json());
  app.use('/api/networks', networkRoutes);
  app.use('/api/gateway', gatewayRoutes);
  app.use('/api/audit-logs', auditRoutes);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(async () => {
    User.findById = original.findById;
    User.findOne = original.findOne;
    manager.getNetwork = original.getNetwork;
    manager.getActiveNetworks = original.getActiveNetworks;
    manager.syncWithInfrastructure = original.sync;
    manager.stopNetwork = original.stop;
    indexer.getAuditLogs = original.getAuditLogs;
    await new Promise((resolve) => server.close(resolve));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const headers = (id) => ({
    Authorization: `Bearer ${jwt.sign({
      id, role: 'developer', tier: users[id].tier, companyName: 'Shared Name',
      workspaceOwnerId: users[id].workspaceOwnerId
    }, process.env.JWT_SECRET)}`,
    'Content-Type': 'application/json'
  });
  const get = (url, id) => fetch(`${base}${url}`, { headers: headers(id) });
  const post = (url, id, body = {}) => fetch(`${base}${url}`, {
    method: 'POST', headers: headers(id), body: JSON.stringify(body)
  });

  assert.equal((await get('/api/networks/protected-network', 'owner')).status, 200);
  assert.equal((await get('/api/networks/protected-network', 'member')).status, 200);
  assert.equal((await get('/api/networks/protected-network', 'other')).status, 404);
  const otherList = await (await get('/api/networks', 'other')).json();
  assert.deepEqual(otherList.networks, []);
  assert.equal((await post('/api/networks/protected-network/stop', 'other')).status, 404);
  assert.equal(stopCalls, 0);
  assert.equal((await post('/api/gateway/protected-network', 'other', {
    jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: []
  })).status, 404);
  assert.equal((await fetch(`${base}/api/gateway/protected-network`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-api-key': otherKey },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] })
  })).status, 404);
  assert.equal((await get('/api/audit-logs?networkId=protected-network', 'other')).status, 404);

  const staleMemberHeaders = headers('member');
  users.member.workspaceOwnerId = 'other';
  assert.equal((await fetch(`${base}/api/networks/protected-network`, { headers: staleMemberHeaders })).status, 404);
  users.member.workspaceOwnerId = 'owner';
  users.member.role = 'auditor';
  assert.equal((await post('/api/networks/protected-network/stop', 'member')).status, 403);
  users.member.role = 'developer';
  users.member.permissions.canViewLogs = false;
  assert.equal((await get('/api/audit-logs?networkId=protected-network', 'member')).status, 403);
  assert.equal((await get('/api/networks/protected-network/logs', 'member')).status, 403);
  users.member.permissions.canViewLogs = true;
  users.member.membershipStatus = 'revoked';
  assert.equal((await get('/api/networks/protected-network', 'member')).status, 403);
  User.findById = () => ({ select: async () => { throw new Error('database unavailable'); } });
  assert.equal((await get('/api/networks/protected-network', 'owner')).status, 503);
});

test('quota uses workspace identity rather than a shared company name', () => {
  const first = { networkId: 'quota-one', companyName: 'Shared Name', workspaceOwnerId: 'owner', status: 'running', templateCategory: 'public' };
  const second = { networkId: 'quota-two', companyName: 'Shared Name', workspaceOwnerId: 'other', status: 'running', templateCategory: 'public' };
  manager.activeNetworks.set(first.networkId, first);
  manager.activeNetworks.set(second.networkId, second);
  try {
    assert.equal(manager.getUserQuota({ id: 'owner', tier: 'tier2_owner', companyName: 'Shared Name' }).used.public, 1);
    assert.equal(manager.getUserQuota({ id: 'member', tier: 'tier3_member', workspaceOwnerId: 'owner', companyName: 'Shared Name' }).used.public, 1);
  } finally {
    manager.activeNetworks.delete(first.networkId);
    manager.activeNetworks.delete(second.networkId);
  }
});

test('legacy network ownership is resolved from the recorded creator and failures are surfaced', async (t) => {
  const legacy = { networkId: 'legacy-owner-test', status: 'stopped', logs: [] };
  const original = indexer.resolveWorkspaceOwnerId;
  let calls = 0;
  indexer.resolveWorkspaceOwnerId = async () => { calls += 1; return 'resolved-owner'; };
  manager.activeNetworks.set(legacy.networkId, legacy);
  t.after(() => {
    indexer.resolveWorkspaceOwnerId = original;
    manager.activeNetworks.delete(legacy.networkId);
  });
  assert.equal((await manager.getNetworkForAccess(legacy.networkId)).workspaceOwnerId, 'resolved-owner');
  assert.equal((await manager.getNetworkForAccess(legacy.networkId)).workspaceOwnerId, 'resolved-owner');
  assert.equal(calls, 1);
  legacy.workspaceOwnerId = null;
  indexer.resolveWorkspaceOwnerId = async () => { throw new Error('creator not found'); };
  await assert.rejects(manager.getNetworkForAccess(legacy.networkId), /creator not found/);
  assert.equal(legacy.workspaceOwnerId, null);
});
