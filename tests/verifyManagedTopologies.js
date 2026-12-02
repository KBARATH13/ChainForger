const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const Docker = require('dockerode');
const { JsonRpcProvider, Wallet } = require('ethers');
const { ensureNetworkBridge, removeNetworkBridge } = require('../src/services/networkBridges');
const { spawnDockerContainer } = require('../src/services/privateNetwork');

const docker = new Docker(
  process.env.DOCKER_HOST
    ? { host: process.env.DOCKER_HOST }
    : process.platform === 'win32'
      ? { socketPath: '//./pipe/docker_engine' }
      : { socketPath: '/var/run/docker.sock' }
);

const scenarios = [
  {
    name: 'private-clique',
    templateCategory: 'private',
    consensus: 'clique',
    participantCount: 2,
    port: 19201,
    chainId: 31381
  },
  {
    name: 'consortium-clique',
    templateCategory: 'consortium',
    consensus: 'clique',
    participantCount: 4,
    validatorSignerCount: 4,
    port: 19201,
    chainId: 31383
  }
];

async function request(url, method, params = []) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(5000)
  });
  const payload = await response.json();
  if (payload.error) throw new Error(`${method}: ${payload.error.message}`);
  return payload.result;
}

async function waitFor(predicate, description, timeout = 60000) {
  const deadline = Date.now() + timeout;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const value = await predicate();
      if (value) return value;
    } catch (err) {
      lastError = err;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`${description}: ${lastError?.message || 'timed out'}`);
}

async function readContainerFile(container, path) {
  const exec = await container.exec({
    Cmd: ['/bin/sh', '-c', `cat ${path}`],
    AttachStdout: true,
    AttachStderr: true
  });
  const stream = await exec.start({ hijack: true, stdin: false });
  const stdout = [];
  const stderr = [];
  await new Promise((resolve, reject) => {
    container.modem.demuxStream(
      stream,
      { write: (chunk) => stdout.push(Buffer.from(chunk)) },
      { write: (chunk) => stderr.push(Buffer.from(chunk)) }
    );
    stream.on('end', resolve);
    stream.on('error', reject);
  });
  const result = Buffer.concat(stdout).toString('utf8');
  if (!result && stderr.length) {
    throw new Error(Buffer.concat(stderr).toString('utf8'));
  }
  return result;
}

async function signerWallet(record) {
  const validator = record.containers[0];
  if (record.consensus === 'clique') {
    const password = (await readContainerFile(validator, '/chainforger-data/password.txt')).trim();
    const keystore = await readContainerFile(
      validator,
      '/chainforger-data/validator-1/keystore/validator-1.json'
    );
    return Wallet.fromEncryptedJsonSync(keystore, password);
  }
  const privateKey = (await readContainerFile(
    validator,
    '/chainforger-data/validator-1/nodekey'
  )).trim();
  return new Wallet(`0x${privateKey}`);
}

async function stopTopology(record) {
  for (const container of [...record.containers].reverse()) {
    await container.stop({ t: 3 }).catch((err) => {
      if (err.statusCode !== 304 && err.statusCode !== 404) throw err;
    });
    await container.remove({ force: true }).catch((err) => {
      if (err.statusCode !== 404) throw err;
    });
  }
  record.container = null;
  record.containerId = null;
  record.containers = [];
  for (const node of record.topology.nodes) node.containerId = null;
}

async function deployScenario(scenario, manager) {
  const networkId = `phase3-${scenario.name}-${randomUUID().slice(0, 8)}`;
  const record = {
    ...scenario,
    networkId,
    type: 'docker',
    blockTime: 2,
    gasParameters: { blockGasLimit: '30000000' },
    dataVolume: `chainforger-network-${randomUUID()}`,
    topologyVersion: 0,
    logs: []
  };
  record.directRpcUrl = `http://127.0.0.1:${record.port}`;

  const networkName = await ensureNetworkBridge(docker, record);
  try {
    await spawnDockerContainer(manager, record, { networkName });
  } catch (err) {
    for (const message of (manager.logs?.get(record.networkId) || []).slice(-40)) {
      console.error(`[${record.networkId}:debug] ${message}`);
    }
    for (const container of record.containers || []) {
      const details = await container.inspect().catch(() => null);
      if (details) {
        console.error(JSON.stringify({
          container: details.Name,
          state: details.State,
          ports: details.NetworkSettings?.Ports
        }));
      }
    }
    await cleanup([record]);
    throw err;
  }
  return { record, networkName };
}

async function verifyScenario(scenario, manager, priorRecipient) {
  const { record } = await deployScenario(scenario, manager);
  try {
    const chainId = await request(record.directRpcUrl, 'eth_chainId');
    assert.equal(BigInt(chainId), BigInt(record.chainId));

    const peers = await waitFor(
      async () => Number.parseInt(await request(record.directRpcUrl, 'net_peerCount'), 16),
      'RPC member did not discover peers'
    );
    assert.ok(peers >= record.participantCount - 1, `Expected peers, received ${peers}`);

    const firstBlock = Number.parseInt(await request(record.directRpcUrl, 'eth_blockNumber'), 16);
    await waitFor(async () => (
      Number.parseInt(await request(record.directRpcUrl, 'eth_blockNumber'), 16) > firstBlock
    ), 'network did not produce a new block', 90000);

    const provider = new JsonRpcProvider(record.directRpcUrl);
    const wallet = (await signerWallet(record)).connect(provider);
    const recipient = Wallet.createRandom().address;
    const tx = await wallet.sendTransaction({ to: recipient, value: 1n });
    const receipt = await tx.wait(1);
    assert.equal(receipt.status, 1);
    assert.equal(await provider.getBalance(recipient), 1n);
    if (priorRecipient) {
      assert.equal(await provider.getBalance(priorRecipient), 0n);
    }

    const persistedBlock = await provider.getBlockNumber();
    await stopTopology(record);
    await spawnDockerContainer(manager, record, {
      networkName: await ensureNetworkBridge(docker, record)
    });
    assert.ok(await provider.getBlockNumber() >= persistedBlock);
    assert.equal(await provider.getBalance(recipient), 1n);

    console.log(JSON.stringify({
      scenario: scenario.name,
      chainId: record.chainId,
      requestedPort: scenario.port,
      rpcPort: record.port,
      nodes: record.topology.nodes.length,
      peers,
      transactionHash: receipt.hash,
      restartedBlock: await provider.getBlockNumber()
    }));
    return { record, recipient };
  } catch (err) {
    console.error(`[${scenario.name}] ${err.message}`);
    for (const entry of record.logs.slice(-30)) {
      console.error(`[${scenario.name}:${entry.stream}] ${entry.message}`);
    }
    await cleanup([record]);
    throw err;
  }
}

async function cleanup(records) {
  for (const record of records.reverse()) {
    try {
      if (record.containers) await stopTopology(record);
      await removeNetworkBridge(docker, record);
    } catch (err) {
      console.error(`[cleanup] Could not remove topology "${record.networkId}": ${err.message}`);
    }
    try {
      await docker.getVolume(record.dataVolume).remove({ force: true });
    } catch (err) {
      if (err.statusCode !== 404) {
        console.error(`[cleanup] Could not remove test volume "${record.dataVolume}": ${err.message}`);
      }
    }
  }
}

async function main() {
  await docker.ping();
  const manager = {
    docker,
    appendLog: (networkId, stream, message) => {
      const entries = manager.logs.get(networkId) || [];
      entries.push(message.trim());
      if (entries.length > 200) entries.shift();
      manager.logs.set(networkId, entries);
      if (/error|fatal|exception|invalid|cannot|failed/i.test(message)) {
        console.error(`[${networkId}:${stream}] ${message.trim()}`);
      }
    },
    logs: new Map()
  };
  const deployed = [];
  let priorRecipient;
  try {
    const selected = process.env.CF_ACCEPTANCE_SCENARIOS
      ? scenarios.filter((scenario) => process.env.CF_ACCEPTANCE_SCENARIOS.split(',').includes(scenario.name))
      : scenarios;
    for (const scenario of selected) {
      const result = await verifyScenario(scenario, manager, priorRecipient);
      deployed.push(result.record);
      priorRecipient = result.recipient;
    }
  } finally {
    await cleanup(deployed);
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
