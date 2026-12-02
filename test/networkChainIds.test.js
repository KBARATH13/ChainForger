const test = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-only-secret';
const networkManager = require('../src/services/networkManager');

test('active managed networks receive distinct MetaMask chain IDs', (t) => {
  const originalNetworks = new Map(networkManager.activeNetworks);
  networkManager.activeNetworks.clear();
  networkManager.activeNetworks.set('first', {
    networkId: 'first',
    chainId: 31337,
    status: 'running'
  });
  networkManager.activeNetworks.set('second', {
    networkId: 'second',
    chainId: 31338,
    status: 'stopped'
  });
  t.after(() => {
    networkManager.activeNetworks.clear();
    for (const [key, value] of originalNetworks) {
      networkManager.activeNetworks.set(key, value);
    }
  });

  assert.equal(networkManager.getAvailableChainId(31338), 31339);
  assert.equal(networkManager.getAvailableChainId(31338, 'first'), 31339);
  assert.equal(networkManager.getAvailableChainId(31337), 31339);
  assert.equal(networkManager.getAvailableChainId(40000), 40000);
});

test('one workspace may have only one running quick deployment across categories', (t) => {
  const originalNetworks = new Map(networkManager.activeNetworks);
  networkManager.activeNetworks.clear();
  networkManager.activeNetworks.set('quick-public', {
    networkId: 'quick-public',
    workspaceOwnerId: 'owner-1',
    deploymentMethod: 'quick',
    templateCategory: 'public',
    status: 'running'
  });
  networkManager.activeNetworks.set('advanced-private', {
    networkId: 'advanced-private',
    workspaceOwnerId: 'owner-1',
    deploymentMethod: 'advanced',
    templateCategory: 'private',
    status: 'running'
  });
  t.after(() => {
    networkManager.activeNetworks.clear();
    for (const [key, value] of originalNetworks) {
      networkManager.activeNetworks.set(key, value);
    }
  });

  const quota = networkManager.getUserQuota({
    id: 'owner-1',
    tier: 'tier2_owner'
  });
  assert.deepEqual(quota.activeQuickDeployment, {
    networkId: 'quick-public',
    templateCategory: 'public'
  });
  assert.equal(quota.used.total, 2);
});

test('a different-category quick deployment is rejected while one is running', async (t) => {
  const originalNetworks = new Map(networkManager.activeNetworks);
  networkManager.activeNetworks.clear();
  networkManager.activeNetworks.set('quick-public', {
    networkId: 'quick-public',
    workspaceOwnerId: 'owner-1',
    deploymentMethod: 'quick',
    templateCategory: 'public',
    status: 'running'
  });
  t.after(() => {
    networkManager.activeNetworks.clear();
    for (const [key, value] of originalNetworks) {
      networkManager.activeNetworks.set(key, value);
    }
  });

  await assert.rejects(
    networkManager.deployNetwork({
      networkId: 'quick-private',
      deploymentMethod: 'quick',
      templateCategory: 'private',
      user: {
        id: 'owner-1',
        role: 'developer',
        tier: 'tier2_owner',
        workspaceOwnerId: 'owner-1',
        companyName: 'Test Workspace'
      }
    }),
    (error) => error.code === 'QUICK_DEPLOYMENT_ACTIVE' && error.statusCode === 409
  );
});
