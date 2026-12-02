const test = require('node:test');
const assert = require('node:assert/strict');
const { ensureNetworkBridge, removeNetworkBridge } = require('../src/services/networkBridges');
const networkManager = require('../src/services/networkManager');
const Deployment = require('../src/models/Deployment');
const RetainedNetworkVolume = require('../src/models/RetainedNetworkVolume');
const indexer = require('../src/services/indexer');

function dockerStub() {
  const networks = new Map();
  const docker = {
    getNetwork(name) {
      return {
        async inspect() {
          if (!networks.has(name)) {
            const error = new Error('not found');
            error.statusCode = 404;
            throw error;
          }
          return networks.get(name);
        },
        async remove() {
          networks.delete(name);
        }
      };
    },
    async createNetwork(options) {
      networks.set(options.Name, { ...options, Containers: {} });
      return this.getNetwork(options.Name);
    }
  };
  return { docker, networks };
}

function deployment(id, suffix) {
  return {
    networkId: id,
    dataVolume: `chainforger-network-00000000-0000-4000-8000-${suffix.padStart(12, '0')}`
  };
}

test('each deployment receives a separate bridge which is removed on cleanup', async () => {
  const { docker, networks } = dockerStub();
  const first = deployment('private-one', '1');
  const second = deployment('private-two', '2');
  const firstName = await ensureNetworkBridge(docker, first);
  const secondName = await ensureNetworkBridge(docker, second);

  assert.notEqual(firstName, secondName);
  assert.equal(networks.get(firstName).Driver, 'bridge');
  assert.match(networks.get(firstName).IPAM.Config[0].Subnet, /^10\./);
  assert.equal(networks.get(firstName).Labels['com.chainforger.network-id'], first.networkId);
  assert.equal(await ensureNetworkBridge(docker, first), firstName);

  await removeNetworkBridge(docker, first);
  assert.equal(networks.has(firstName), false);
  assert.equal(networks.has(secondName), true);
});

test('bridge ownership and attached containers are checked before reuse or deletion', async () => {
  const { docker, networks } = dockerStub();
  const network = deployment('private-one', '3');
  const name = await ensureNetworkBridge(docker, network);
  networks.get(name).Labels['com.chainforger.network-id'] = 'another-network';
  await assert.rejects(ensureNetworkBridge(docker, network), /owned/i);
  await assert.rejects(removeNetworkBridge(docker, network), /owned/i);
  assert.equal(networks.has(name), true);

  networks.get(name).Labels['com.chainforger.network-id'] = network.networkId;
  networks.get(name).Containers = { 'existing-container': {} };
  await assert.rejects(ensureNetworkBridge(docker, network), /attached/i);
  await assert.rejects(removeNetworkBridge(docker, network), /attached/i);
  assert.equal(networks.has(name), true);
});

test('legacy deployments without a managed volume leave shared networks untouched', async () => {
  const { docker, networks } = dockerStub();
  networks.set('chainforger-private-net', { Labels: {} });
  await removeNetworkBridge(docker, { networkId: 'legacy' });
  assert.equal(networks.has('chainforger-private-net'), true);
  await assert.rejects(ensureNetworkBridge(docker, { networkId: 'invalid' }), /volume/i);
});

test('stopping a deployment removes its bridge but not its retained data volume', async (t) => {
  const { docker, networks } = dockerStub();
  const network = {
    ...deployment('stop-test', '4'),
    type: 'docker',
    status: 'running',
    logs: []
  };
  const name = await ensureNetworkBridge(docker, network);
  networks.get(name).Containers = { 'test-container': {} };
  network.container = {
    stop: async () => {},
    remove: async () => { networks.get(name).Containers = {}; }
  };
  const originalDocker = networkManager.docker;
  networkManager.docker = docker;
  networkManager.activeNetworks.set(network.networkId, network);
  t.after(() => {
    networkManager.docker = originalDocker;
    networkManager.activeNetworks.delete(network.networkId);
  });

  await networkManager.stopNetwork(network.networkId);
  assert.equal(network.status, 'stopped');
  assert.equal(networks.has(name), false);
  assert.equal(network.dataVolume, deployment('stop-test', '4').dataVolume);
});

test('bridge cleanup failure is reported after container removal and can be retried', async (t) => {
  const { docker, networks } = dockerStub();
  const network = {
    ...deployment('cleanup-test', '5'),
    type: 'docker',
    status: 'running',
    logs: [],
    container: { stop: async () => {}, remove: async () => {} }
  };
  const name = await ensureNetworkBridge(docker, network);
  networks.get(name).Containers = { 'other-container': {} };
  const originalDocker = networkManager.docker;
  networkManager.docker = docker;
  networkManager.activeNetworks.set(network.networkId, network);
  t.after(() => {
    networkManager.docker = originalDocker;
    networkManager.activeNetworks.delete(network.networkId);
  });

  await assert.rejects(networkManager.stopNetwork(network.networkId), /bridge.*attached/i);
  assert.equal(network.status, 'stopped');
  assert.equal(networks.has(name), true);
  networks.get(name).Containers = {};
  await networkManager.stopNetwork(network.networkId);
  assert.equal(networks.has(name), false);
});

test('network manager launches separate category deployments on their own bridges', async (t) => {
  const { docker, networks } = dockerStub();
  const volumes = new Map();
  const containers = new Map();
  const started = [];
  let nextContainerId = 0;
  docker.ping = async () => {};
  docker.getContainer = (id) => containers.get(id);
  docker.getVolume = (name) => ({
    inspect: async () => {
      if (!volumes.has(name)) {
        const error = new Error('not found');
        error.statusCode = 404;
        throw error;
      }
      return volumes.get(name);
    }
  });
  docker.createVolume = async ({ Name, Labels }) => {
    volumes.set(Name, { Name, Labels });
    return docker.getVolume(Name);
  };
  docker.createContainer = async (options) => {
    if (options.name.includes('failed-test-bridge')) throw new Error('test container creation failure');
    const name = options.HostConfig.NetworkMode;
    if (name) started.push(name);
    const id = `container-${++nextContainerId}`;
    const container = {
      id,
      start: async () => {
        if (name) networks.get(name).Containers[id] = {};
      },
      stop: async () => {},
      wait: async () => ({ StatusCode: 0 }),
      remove: async () => {
        if (name) networks.get(name).Containers = {};
      },
      logs: (_options, callback) => callback(null, null)
    };
    containers.set(id, container);
    return container;
  };
  const original = {
    docker: networkManager.docker,
    persist: networkManager.persistNetworkRecord,
    exists: Deployment.exists,
    findOneAndUpdate: Deployment.findOneAndUpdate,
    readyState: Deployment.db.readyState,
    startIndexing: indexer.startIndexing,
    fetch: globalThis.fetch
  };
  networkManager.docker = docker;
  networkManager.persistNetworkRecord = async () => {};
  Deployment.exists = async () => false;
  Deployment.findOneAndUpdate = async () => {};
  Deployment.db.readyState = 1;
  indexer.startIndexing = () => {};
  globalThis.fetch = async (url) => ({
    ok: true,
    json: async () => ({
      result: new URL(url).port === '19002' ? '0x7a6a' : '0x7a69'
    })
  });
  t.after(() => {
    networkManager.docker = original.docker;
    networkManager.persistNetworkRecord = original.persist;
    Deployment.exists = original.exists;
    Deployment.findOneAndUpdate = original.findOneAndUpdate;
    Deployment.db.readyState = original.readyState;
    indexer.startIndexing = original.startIndexing;
    globalThis.fetch = original.fetch;
    networkManager.activeNetworks.delete('private-test-bridge');
    networkManager.activeNetworks.delete('consortium-test-bridge');
    networkManager.activeNetworks.delete('failed-test-bridge');
  });

  const user = { id: 'owner', tier: 'tier2_owner', companyName: 'Test Org' };
  for (const [networkId, templateCategory, port, consensus, participantCount] of [
    ['private-test-bridge', 'private', 19001, 'clique', 1],
    ['consortium-test-bridge', 'consortium', 19002, 'clique', 4]
  ]) {
    await networkManager.deployNetwork({
      networkId,
      templateCategory,
      type: 'docker',
      port,
      chainId: 31337,
      blockTime: 2,
      consensus,
      participantCount,
      validatorSignerCount: participantCount,
      user
    });
  }
  assert.equal(started.length, 7);
  assert.notEqual(started[0], started.at(-1));
  assert.deepEqual(new Set(started).size, 2);
  assert.deepEqual(Array.from(new Set(started), (name) => networks.get(name).Labels['com.chainforger.managed']), [
    'network-bridge', 'network-bridge'
  ]);
  for (const networkId of ['private-test-bridge', 'consortium-test-bridge']) {
    const before = networkManager.activeNetworks.get(networkId);
    const volume = before.dataVolume;
    const nodes = before.topology.nodes.map(({ nodeId, role, address }) => ({ nodeId, role, address }));
    const validatorNodes = before.validatorNodes.map(({ nodeId, address }) => ({ nodeId, address }));
    await networkManager.stopNetwork(networkId);
    await networkManager.restartNetwork(networkId);
    const after = networkManager.activeNetworks.get(networkId);
    assert.equal(after.status, 'running');
    assert.equal(after.dataVolume, volume);
    assert.deepEqual(after.topology.nodes.map(({ nodeId, role, address }) => ({ nodeId, role, address })), nodes);
    assert.deepEqual(after.validatorNodes.map(({ nodeId, address }) => ({ nodeId, address })), validatorNodes);
  }
  await assert.rejects(networkManager.deployNetwork({
    networkId: 'failed-test-bridge',
    templateCategory: 'private',
    type: 'docker',
    port: 19003,
    chainId: 31337,
    blockTime: 2,
    consensus: 'clique',
    participantCount: 1,
    user
  }), /test container creation failure/);
  assert.equal(networks.size, 2);
});

test('reconciliation recreates only the missing managed node without restarting the network', async (t) => {
  const { docker, networks } = dockerStub();
  const network = {
    ...deployment('drift-test', '6'),
    type: 'docker',
    status: 'running',
    autoStart: true,
    containerId: 'gateway-id',
    participantCount: 1,
    chainId: 1337,
    port: 18545,
    directRpcUrl: 'http://127.0.0.1:18545',
    topologyVersion: 1,
    topology: {
      client: 'geth',
      consensus: 'clique',
      nodes: [
        { nodeId: 'validator-1', role: 'validator', containerName: 'validator-1', address: '0x1', dataPath: '/chainforger-data/validator-1', containerId: 'missing-container' },
        { nodeId: 'rpc-member', role: 'gateway', containerName: 'rpc-member', address: '0x2', dataPath: '/chainforger-data/rpc-member', containerId: 'gateway-id' }
      ]
    },
    logs: []
  };
  const bridge = await ensureNetworkBridge(docker, network);
  networks.get(bridge).Containers = { 'gateway-id': {} };
  docker.getVolume = () => ({ inspect: async () => ({ Labels: {
    'com.chainforger.managed': 'network-state', 'com.chainforger.network-id': network.networkId
  } }) });
  const gateway = {
    id: 'gateway-id',
    inspect: async () => ({
      Id: 'gateway-id', Name: '/rpc-member', State: { Running: true },
      HostConfig: { NetworkMode: bridge },
      Config: { Labels: { 'com.chainforger.managed': 'network-node',
        'com.chainforger.network-id': network.networkId, 'com.chainforger.node-id': 'rpc-member',
        'com.chainforger.role': 'gateway' } },
      Mounts: [{ Name: network.dataVolume, Destination: '/chainforger-data' }]
    })
  };
  docker.getContainer = (id) => id === 'gateway-id' ? gateway : { id };
  const created = [];
  docker.createContainer = async (options) => {
    created.push(options);
    return { id: 'new-validator', start: async () => {}, logs: (_options, cb) => cb(null, null) };
  };
  const original = {
    docker: networkManager.docker,
    hydrate: networkManager.hydrateFromDatabase,
    containers: networkManager.getDockerContainers,
    restart: networkManager.restartNetwork,
    persist: networkManager.persistNetworkRecord,
    fetch: globalThis.fetch,
    startIndexing: indexer.startIndexing,
    readyState: Deployment.db.readyState,
    deleteOne: Deployment.deleteOne,
    retain: RetainedNetworkVolume.updateOne
  };
  networkManager.docker = docker;
  networkManager.hydrateFromDatabase = async () => {};
  networkManager.getDockerContainers = async () => [{ Id: 'gateway-id', Names: ['/rpc-member'], State: 'running' }];
  networkManager.restartNetwork = async () => assert.fail('healthy nodes should not be restarted');
  networkManager.persistNetworkRecord = async () => {};
  indexer.startIndexing = () => {};
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ result: '0x539' }) });
  Deployment.db.readyState = 1;
  Deployment.deleteOne = async () => { assert.fail('managed deployment was deleted'); };
  RetainedNetworkVolume.updateOne = async () => { assert.fail('active state was retained for deletion'); };
  networkManager.activeNetworks.set(network.networkId, network);
  t.after(() => {
    networkManager.docker = original.docker;
    networkManager.hydrateFromDatabase = original.hydrate;
    networkManager.getDockerContainers = original.containers;
    networkManager.restartNetwork = original.restart;
    networkManager.persistNetworkRecord = original.persist;
    globalThis.fetch = original.fetch;
    indexer.startIndexing = original.startIndexing;
    Deployment.db.readyState = original.readyState;
    Deployment.deleteOne = original.deleteOne;
    RetainedNetworkVolume.updateOne = original.retain;
    networkManager.activeNetworks.delete(network.networkId);
  });

  await networkManager.syncWithInfrastructure();
  assert.equal(networks.has(bridge), true);
  assert.equal(created.length, 1);
  assert.equal(created[0].name, 'validator-1');
  assert.equal(network.topology.nodes[0].containerId, 'new-validator');
  assert.equal(network.topology.nodes[1].containerId, 'gateway-id');
  assert.equal(networkManager.activeNetworks.has(network.networkId), true);
});

test('reconciliation does not restart a topology while its deployment is in progress', async (t) => {
  const networkId = 'deploying-topology';
  const original = {
    hydrate: networkManager.hydrateFromDatabase,
    containers: networkManager.getDockerContainers,
    restart: networkManager.restartNetwork
  };
  networkManager.hydrateFromDatabase = async () => {};
  networkManager.getDockerContainers = async () => [];
  networkManager.restartNetwork = async () => {
    assert.fail('An in-progress deployment should not be reconciled');
  };
  networkManager.activeNetworks.set(networkId, {
    networkId,
    type: 'docker',
    status: 'starting',
    autoStart: true,
    topologyVersion: 1,
    topology: { nodes: [] },
    logs: []
  });
  networkManager.deploymentsInProgress.add(networkId);
  t.after(() => {
    networkManager.hydrateFromDatabase = original.hydrate;
    networkManager.getDockerContainers = original.containers;
    networkManager.restartNetwork = original.restart;
    networkManager.activeNetworks.delete(networkId);
    networkManager.deploymentsInProgress.delete(networkId);
  });

  await networkManager.syncWithInfrastructure();
  assert.equal(networkManager.activeNetworks.get(networkId).status, 'starting');
});

test('hydration retains block time when a managed topology is later repaired', async (t) => {
  const networkId = 'hydrate-block-time';
  const originalFind = Deployment.find;
  const originalReady = Deployment.db.readyState;
  Deployment.db.readyState = 1;
  Deployment.find = async () => [{ networkId, type: 'docker', blockTime: 7 }];
  t.after(() => {
    Deployment.find = originalFind;
    Deployment.db.readyState = originalReady;
    networkManager.activeNetworks.delete(networkId);
  });
  await networkManager.hydrateFromDatabase();
  assert.equal(networkManager.activeNetworks.get(networkId).blockTime, 7);
});

test('network deletion is excluded from infrastructure reconciliation', async (t) => {
  const networkId = 'delete-in-progress';
  const original = {
    hydrate: networkManager.hydrateFromDatabase,
    containers: networkManager.getDockerContainers,
    stop: networkManager.stopNetwork,
    restart: networkManager.restartNetwork,
    readyState: Deployment.db.readyState
  };
  let finishStop;
  networkManager.hydrateFromDatabase = async () => {};
  networkManager.getDockerContainers = async () => [];
  networkManager.stopNetwork = () => new Promise((resolve) => {
    finishStop = resolve;
  });
  networkManager.restartNetwork = async () => {
    assert.fail('A deleting topology must not be reconciled or restarted');
  };
  Deployment.db.readyState = 0;
  networkManager.activeNetworks.set(networkId, {
    networkId,
    type: 'docker',
    status: 'running',
    autoStart: true,
    topologyVersion: 1,
    topology: { nodes: [{ nodeId: 'validator-1', role: 'validator' }] },
    logs: []
  });
  t.after(() => {
    if (finishStop) finishStop();
    networkManager.hydrateFromDatabase = original.hydrate;
    networkManager.getDockerContainers = original.containers;
    networkManager.stopNetwork = original.stop;
    networkManager.restartNetwork = original.restart;
    Deployment.db.readyState = original.readyState;
    networkManager.activeNetworks.delete(networkId);
    networkManager.deploymentsInProgress.delete(networkId);
  });

  const deleting = networkManager.deleteNetwork(networkId);
  while (!finishStop) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(networkManager.deploymentsInProgress.has(networkId), true);

  await networkManager.syncWithInfrastructure();
  finishStop();
  await deleting;

  assert.equal(networkManager.activeNetworks.has(networkId), false);
  assert.equal(networkManager.deploymentsInProgress.has(networkId), false);
});
