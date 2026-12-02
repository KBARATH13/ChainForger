const test = require('node:test');
const assert = require('node:assert/strict');
const {
  spawnDockerContainer,
  repairDockerTopology,
  runtimeFor,
  validatorCount,
  gethCommand
} = require('../src/services/privateNetwork');

const volumeName = 'chainforger-network-00000000-0000-4000-8000-000000000001';

function topology(consensus, validators) {
  const nodes = Array.from({ length: validators }, (_, index) => ({
    nodeId: `validator-${index + 1}`,
    role: 'validator',
    address: `0x${String(index + 1).padStart(40, '0')}`,
    enodePublicKey: `${String(index + 1).padStart(128, '0')}`,
    dataPath: `/chainforger-data/validator-${index + 1}`,
    p2pPort: 30303,
    containerName: `validator-${index + 1}`,
    containerId: null
  }));
  nodes.push({
    nodeId: 'rpc-member',
    role: 'gateway',
    address: '0x9999999999999999999999999999999999999999',
    enodePublicKey: '9'.repeat(128),
    dataPath: '/chainforger-data/rpc-member',
    p2pPort: 30303,
    containerName: 'rpc-member',
    containerId: null
  });
  return {
    client: 'geth',
    consensus,
    nodes
  };
}

function dockerHarness() {
  const options = [];
  const docker = {
    ping: async () => {},
    getNetwork: () => ({
      inspect: async () => ({ IPAM: { Config: [{ Subnet: '172.20.0.0/16' }] } })
    }),
    getVolume: () => ({
      inspect: async () => ({
        Labels: {
          'com.chainforger.managed': 'network-state',
          'com.chainforger.network-id': 'private-test'
        }
      })
    }),
    createContainer: async (containerOptions) => {
      options.push(containerOptions);
      return {
        id: `container-${options.length}`,
        start: async () => {},
        wait: async () => ({ StatusCode: 0 }),
        remove: async () => {},
        logs: (_logOptions, callback) => callback(null, null)
      };
    }
  };
  return { docker, options };
}

test('zero-base-fee Geth deployments retain a 1 wei miner gas-price minimum', () => {
  const nodes = topology('clique', 1).nodes;
  const command = gethCommand({
    chainId: 1337,
    gasParameters: { blockGasLimit: '30000000', zeroGasMode: true }
  }, nodes, nodes[0]);
  const gasPriceIndex = command.indexOf('--miner.gasprice');

  assert.notEqual(gasPriceIndex, -1);
  assert.equal(command[gasPriceIndex + 1], '1');
});

test('managed Geth peer commands use assigned bridge IPs instead of container DNS names', () => {
  const nodes = topology('clique', 2).nodes;
  nodes[0].containerIp = '172.20.0.10';
  nodes[1].containerIp = '172.20.0.11';

  const command = gethCommand({
    chainId: 1337,
    gasParameters: { blockGasLimit: '30000000', zeroGasMode: true }
  }, nodes, nodes[1]);

  assert.ok(command.includes(
    `enode://${nodes[0].enodePublicKey}@172.20.0.10:30303`
  ));
  assert.ok(!command.includes(
    `enode://${nodes[0].enodePublicKey}@${nodes[0].containerName}:30303`
  ));
});

for (const scenario of [
  { consensus: 'clique', validators: 2, category: 'private', image: 'ethereum/client-go' },
  { consensus: 'clique', validators: 4, category: 'consortium', image: 'ethereum/client-go' }
]) {
  test(`${scenario.category} ${scenario.consensus} creates ${scenario.validators} validators and one RPC member`, async (t) => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => ({
      ok: true,
      json: async () => ({ result: '0x539' })
    });
    t.after(() => { globalThis.fetch = originalFetch; });

    const { docker, options } = dockerHarness();
    const networkRecord = {
      networkId: 'private-test',
      templateCategory: scenario.category,
      consensus: scenario.consensus,
      participantCount: scenario.validators,
      validatorSignerCount: scenario.validators,
      port: 18545,
      chainId: 1337,
      blockTime: 2,
      gasParameters: { blockGasLimit: '30000000' },
      dataVolume: volumeName,
      topologyVersion: 1,
      topology: topology(scenario.consensus, scenario.validators)
    };

    await spawnDockerContainer(
      { docker, appendLog: () => {} },
      networkRecord,
      { networkName: 'chainforger-private' }
    );

    const nodeOptions = options.filter(
      (entry) => entry.Labels['com.chainforger.managed'] === 'network-node'
    );
    assert.equal(nodeOptions.length, scenario.validators + 1);
    assert.ok(nodeOptions.every((entry) => entry.Image.includes(scenario.image)));
    assert.ok(nodeOptions.every((entry) => entry.HostConfig.Mounts[0].Source === volumeName));
    const rpc = nodeOptions.at(-1);
    assert.equal(rpc.Labels['com.chainforger.role'], 'gateway');
    assert.equal(rpc.HostConfig.PortBindings['8545/tcp'][0].HostIp, '127.0.0.1');
    assert.equal(rpc.HostConfig.PortBindings['8545/tcp'][0].HostPort, '18545');
    assert.ok(nodeOptions.slice(0, -1).every(
      (entry) => Object.keys(entry.HostConfig.PortBindings).length === 0
    ));
    assert.ok(nodeOptions.slice(1).every(
      (entry) => entry.Cmd.join(' ').includes('enode://')
    ));
    assert.equal(networkRecord.containerId, `container-${nodeOptions.length + 1}`);
    assert.equal(networkRecord.topology.nodes.filter((node) => node.containerId).length, scenario.validators + 1);
  });
}

test('runtime selection accepts only Geth Clique for managed deployments', () => {
  assert.equal(runtimeFor({ templateCategory: 'private', consensus: 'clique' }).client, 'geth');
  assert.equal(runtimeFor({ templateCategory: 'consortium', consensus: 'clique' }).client, 'geth');
  assert.throws(
    () => runtimeFor({ templateCategory: 'private', consensus: 'ibft' }),
    /only Geth Clique/
  );
  assert.throws(
    () => validatorCount({ templateCategory: 'consortium', participantCount: 0 }),
    /between 1 and 20/
  );
});

for (const { nodeId, stopped } of [
  { nodeId: 'validator-1', stopped: false },
  { nodeId: 'rpc-member', stopped: false },
  { nodeId: 'validator-1', stopped: true }
]) {
  test(`repair ${stopped ? 'starts stopped' : 'recreates missing'} ${nodeId} without disturbing other nodes`, async (t) => {
    const network = {
      networkId: 'private-test', templateCategory: 'private', consensus: 'clique',
      participantCount: 2, port: 18545, chainId: 1337, dataVolume: volumeName,
      directRpcUrl: 'http://127.0.0.1:18545', topologyVersion: 1,
      topology: topology('clique', 2)
    };
    const nodes = network.topology.nodes;
    for (const node of nodes) node.containerId = `${node.nodeId}-old`;
    const present = nodes.filter((node) => stopped || node.nodeId !== nodeId);
    let started = 0;
    const byId = new Map(present.map((node) => [node.containerId, {
      id: node.containerId,
      start: async () => { started++; },
      inspect: async () => ({
        Id: node.containerId, Name: `/${node.containerName}`, State: { Running: !(stopped && node.nodeId === nodeId) },
        HostConfig: { NetworkMode: 'test-bridge' },
        Config: { Labels: { 'com.chainforger.managed': 'network-node',
          'com.chainforger.network-id': network.networkId, 'com.chainforger.node-id': node.nodeId,
          'com.chainforger.role': node.role } },
        Mounts: [{ Name: volumeName, Destination: '/chainforger-data' }]
      })
    }]));
    const created = [];
    const docker = {
      getVolume: () => ({ inspect: async () => ({ Labels: {
        'com.chainforger.managed': 'network-state', 'com.chainforger.network-id': network.networkId
      } }) }),
      getNetwork: () => ({ inspect: async () => ({
        Name: 'test-bridge', Driver: 'bridge', Labels: {
          'com.chainforger.managed': 'network-bridge', 'com.chainforger.network-id': network.networkId,
          'com.chainforger.volume': volumeName
        },
        Containers: Object.fromEntries(present.filter((node) => !(stopped && node.nodeId === nodeId)).map((node) => [node.containerId, {}])),
        IPAM: { Config: [{ Subnet: '172.20.0.0/16' }] }
      }) }),
      getContainer: (id) => byId.get(id) || { id },
      createContainer: async (options) => {
        created.push(options);
        return { id: 'new-node', start: async () => {}, logs: (_opts, cb) => cb(null, null) };
      }
    };
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => ({ ok: true, json: async () => ({ result: '0x539' }) });
    t.after(() => { globalThis.fetch = originalFetch; });
    let persisted = 0;
    await repairDockerTopology({ docker, appendLog: () => {}, persistNetworkRecord: async () => { persisted++; } },
      network, present.map((node) => ({ Id: node.containerId, Names: [`/${node.containerName}`] })));
    assert.equal(created.length, stopped ? 0 : 1);
    assert.equal(started, stopped ? 1 : 0);
    if (!stopped) {
      assert.equal(created[0].name, nodeId);
      assert.equal(created[0].HostConfig.Mounts[0].Source, volumeName);
      assert.equal(created[0].HostConfig.NetworkMode, 'test-bridge');
    }
    assert.equal(nodes.find((node) => node.nodeId === nodeId).containerId, stopped ? `${nodeId}-old` : 'new-node');
    for (const node of present) assert.equal(node.containerId, `${node.nodeId}-old`);
    assert.equal(persisted, 1);
  });
}

test('repair refuses a volume owned by another network', async () => {
  const network = {
    networkId: 'private-test', templateCategory: 'private', consensus: 'clique',
    participantCount: 2, dataVolume: volumeName, topology: topology('clique', 2)
  };
  const docker = { getVolume: () => ({ inspect: async () => ({
    Labels: { 'com.chainforger.managed': 'network-state', 'com.chainforger.network-id': 'other' }
  }) }) };
  await assert.rejects(repairDockerTopology({ docker }, network, []), /not owned/);
});

test('repair refuses a foreign container with a matching node name', async () => {
  const network = {
    networkId: 'private-test', templateCategory: 'private', consensus: 'clique',
    participantCount: 2, dataVolume: volumeName, topology: topology('clique', 2)
  };
  const docker = {
    getVolume: () => ({ inspect: async () => ({ Labels: {
      'com.chainforger.managed': 'network-state', 'com.chainforger.network-id': network.networkId
    } }) }),
    getNetwork: () => ({ inspect: async () => ({
      Name: 'test-bridge', Driver: 'bridge', Labels: {
        'com.chainforger.managed': 'network-bridge', 'com.chainforger.network-id': network.networkId,
        'com.chainforger.volume': volumeName
      }, Containers: {}
    }) }),
    getContainer: () => ({ inspect: async () => ({
      Name: '/validator-1', Config: { Labels: { 'com.chainforger.network-id': 'other' } }
    }) })
  };
  await assert.rejects(repairDockerTopology({ docker }, network,
    [{ Id: 'foreign', Names: ['/validator-1'] }]), /not an owned node/);
  assert.equal(network.topology.nodes[0].containerId, null);
});
