const {
  Wallet,
  computeAddress,
  encodeBase64,
  encryptKeystoreJsonSync,
  getBytes,
  hexlify,
  randomBytes,
  SigningKey
} = require('ethers');
const { ensureNetworkVolume } = require('./networkVolumes');
const { inspectNetworkBridge } = require('./networkBridges');
const GenesisGenerator = require('./genesisGenerator');
const net = require('net');

const DEFAULT_GETH_IMAGE = 'ethereum/client-go:v1.13.14';
const VOLUME_PATH = '/chainforger-data';
const PASSWORD_FILE = `${VOLUME_PATH}/password.txt`;

function shellValue(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

function encodedFileCommand(relativePath, contents) {
  const encoded = encodeBase64(getBytes(new TextEncoder().encode(contents)));
  return `mkdir -p $(dirname ${shellValue(`${VOLUME_PATH}/${relativePath}`)}) && printf '%s' ${shellValue(encoded)} | base64 -d > ${shellValue(`${VOLUME_PATH}/${relativePath}`)}`;
}

function nodeName(networkRecord, role, index) {
  return `chainforger-${networkRecord.networkId}-${role}-${index + 1}`;
}

function isPortAvailable(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.unref();
    server.once('error', (err) => resolve(err.code !== 'EADDRINUSE'));
    server.listen(port, '127.0.0.1', () => {
      server.close(() => resolve(true));
    });
  });
}

async function findAvailablePort(requestedPort) {
  const start = Number(requestedPort);
  for (let port = start; port <= 65535; port += 1) {
    if (await isPortAvailable(port)) return port;
  }
  throw new Error(`No available loopback RPC port found at or above ${start}.`);
}

function bridgeNodeIps(subnet, count) {
  const [base, prefix] = subnet.split('/');
  const prefixLength = Number(prefix);
  const octets = base.split('.').map(Number);
  const network = ((((octets[0] << 24) >>> 0) + (octets[1] << 16) + (octets[2] << 8) + octets[3]) >>> 0);
  const capacity = 2 ** (32 - prefixLength);
  if (capacity < count + 12) throw new Error(`Docker subnet "${subnet}" is too small for the topology.`);
  return Array.from({ length: count }, (_, index) => {
    const value = network + index + 10;
    return [
      (value >>> 24) & 255,
      (value >>> 16) & 255,
      (value >>> 8) & 255,
      value & 255
    ].join('.');
  });
}

function nodeEnode(node) {
  const host = node.containerIp || node.containerName;
  return `enode://${node.enodePublicKey}@${host}:30303`;
}

function validatorCount(networkRecord) {
  const configured = networkRecord.templateCategory === 'consortium'
    ? networkRecord.validatorSignerCount || networkRecord.participantCount
    : networkRecord.participantCount;
  const count = Number(configured);
  if (!Number.isInteger(count) || count < 1 || count > 20) {
    throw new Error('Validator count must be an integer between 1 and 20.');
  }
  return count;
}

function runtimeFor(networkRecord) {
  const consensus = String(networkRecord.consensus || 'clique').toLowerCase();
  if (consensus !== 'clique') {
    throw new Error(`Unsupported Docker consensus "${consensus}". Managed Private and Consortium networks support only Geth Clique.`);
  }
  return { client: 'geth', consensus: 'clique', image: DEFAULT_GETH_IMAGE };
}

function nodePublicKey(privateKey) {
  const uncompressed = new SigningKey(privateKey).publicKey;
  return hexlify(uncompressed);
}

async function createInitialTopology(networkRecord, runtime) {
  const count = validatorCount(networkRecord);
  const password = hexlify(randomBytes(24)).slice(2);
  const validators = [];

  for (let index = 0; index < count; index += 1) {
    const account = Wallet.createRandom();
    const nodePrivateKey = hexlify(randomBytes(32));
    const publicKey = nodePublicKey(nodePrivateKey);
    validators.push({
      nodeId: `validator-${index + 1}`,
      role: 'validator',
      address: account.address.toLowerCase(),
      enodePublicKey: publicKey.slice(4),
      nodePrivateKey,
      keystore: encryptKeystoreJsonSync(
        { address: account.address, privateKey: account.privateKey },
        password,
        { scrypt: { N: 4096, r: 8, p: 1 } }
      ),
      dataPath: `${VOLUME_PATH}/validator-${index + 1}`,
      p2pPort: 30303,
      containerName: nodeName(networkRecord, 'validator', index)
    });
  }

  const rpcNodePrivateKey = hexlify(randomBytes(32));
  const rpcPublicKey = nodePublicKey(rpcNodePrivateKey);
  const rpcNode = {
    nodeId: 'rpc-member',
    role: 'gateway',
    address: computeAddress(rpcPublicKey).toLowerCase(),
    enodePublicKey: rpcPublicKey.slice(4),
    nodePrivateKey: rpcNodePrivateKey,
    dataPath: `${VOLUME_PATH}/rpc-member`,
    p2pPort: 30303,
    containerName: nodeName(networkRecord, 'rpc', 0)
  };

  return { password, validators, rpcNode };
}

function persistedTopology(networkRecord) {
  const nodes = Array.isArray(networkRecord.topology?.nodes)
    ? networkRecord.topology.nodes
    : [];
  if (nodes.length === 0) return null;
  const validators = nodes.filter((node) => node.role === 'validator');
  const rpcNode = nodes.find((node) => node.role === 'gateway');
  if (!rpcNode || validators.length === 0) {
    throw new Error('Persisted Docker topology is incomplete and cannot be resumed safely.');
  }
  if (validators.length !== validatorCount(networkRecord)) {
    throw new Error('Persisted validator cardinality does not match the deployment configuration; refusing to migrate state.');
  }
  if (networkRecord.topology.client && networkRecord.topology.client !== runtimeFor(networkRecord).client) {
    throw new Error('Persisted client does not match the configured runtime; refusing to migrate state.');
  }
  return { validators, rpcNode };
}

async function prepareTopology(networkRecord, runtime) {
  const persisted = persistedTopology(networkRecord);
  if (persisted) {
    return persisted;
  }
  const initial = await createInitialTopology(networkRecord, runtime);
  const publicNodes = [...initial.validators, initial.rpcNode].map((node) => ({
    nodeId: node.nodeId,
    role: node.role,
    address: node.address,
    enodePublicKey: node.enodePublicKey,
    dataPath: node.dataPath,
    p2pPort: node.p2pPort,
    containerName: node.containerName,
    containerId: node.containerId || null,
    containerIp: node.containerIp || null
  }));
  networkRecord.topology = {
    client: runtime.client,
    consensus: runtime.consensus,
    nodes: publicNodes
  };
  networkRecord.validatorNodes = publicNodes.filter((node) => node.role === 'validator');
  return initial;
}

function publicTopology(topology) {
  return {
    client: topology.client,
    consensus: topology.consensus,
    nodes: topology.nodes.map((node) => ({
      nodeId: node.nodeId,
      role: node.role,
      address: node.address,
      enodePublicKey: node.enodePublicKey,
      dataPath: node.dataPath,
      p2pPort: node.p2pPort,
      containerName: node.containerName,
      containerId: node.containerId || null,
      containerIp: node.containerIp || null
    }))
  };
}

async function pullImage(docker, image, networkManager, networkId) {
  networkManager.appendLog(networkId, 'stdout', `Pulling image ${image} from registry...`);
  await new Promise((resolve, reject) => {
    docker.pull(image, (pullErr, stream) => {
      if (pullErr) return reject(pullErr);
      docker.modem.followProgress(stream, (followErr) => {
        if (followErr) return reject(followErr);
        resolve();
      });
    });
  });
}

async function createContainer(docker, options, image, networkManager, networkId) {
  try {
    return await docker.createContainer(options);
  } catch (err) {
    if (err.statusCode !== 404 && !/no such image/i.test(err.message)) throw err;
    await pullImage(docker, image, networkManager, networkId);
    return docker.createContainer(options);
  }
}

async function waitForRpc(networkRecord) {
  const target = networkRecord.directRpcUrl || `http://127.0.0.1:${networkRecord.port}`;
  const expectedChainId = BigInt(networkRecord.chainId);
  const deadline = Date.now() + 60000;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(target, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }),
        signal: AbortSignal.timeout(2000)
      });
      const payload = await response.json();
      if (!response.ok || !/^0x[0-9a-f]+$/i.test(payload.result || '')) {
        throw new Error(payload.error?.message || `Invalid RPC response (HTTP ${response.status}).`);
      }
      if (BigInt(payload.result) !== expectedChainId) {
        throw new Error(`RPC chain ID ${payload.result} does not match configured chain ID ${networkRecord.chainId}.`);
      }
      return;
    } catch (err) {
      lastError = err;
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
  }
  const containerStates = await Promise.all((networkRecord.containers || []).map(async (container) => {
    const details = typeof container.inspect === 'function'
      ? await container.inspect().catch(() => null)
      : null;
    return {
      name: details?.Name,
      role: details?.Config?.Labels?.['com.chainforger.role'],
      command: details?.Config?.Cmd,
      running: details?.State?.Running,
      exitCode: details?.State?.ExitCode,
      ports: details?.NetworkSettings?.Ports
    };
  }));
  throw new Error(
    `Docker network RPC did not become ready: ${lastError?.message || 'timed out'}; containers=${JSON.stringify(containerStates)}`
  );
}

function attachContainerLogs(networkManager, networkRecord, node, container) {
  container.logs({ follow: true, stdout: true, stderr: true }, (err, stream) => {
    if (err || !stream) return;
    stream.on('data', (chunk) => {
      networkManager.appendLog(
        networkRecord.networkId,
        'stdout',
        `[${node.nodeId}] ${chunk.toString('utf8')}`
      );
    });
    stream.on('error', (streamErr) => {
      networkManager.appendLog(networkRecord.networkId, 'stderr', `[${node.nodeId}] ${streamErr.message}`);
    });
  });
}

function containerOptions(networkRecord, networkName, runtime, image, node, cmd, nodeIp) {
  const exposedPorts = node.role === 'gateway' ? { '8545/tcp': {} } : {};
  const portBindings = node.role === 'gateway'
    ? { '8545/tcp': [{ HostIp: '127.0.0.1', HostPort: String(networkRecord.port) }] }
    : {};
  return {
    Image: image,
    name: node.containerName,
    Entrypoint: runtime.client === 'geth' ? ['geth'] : ['besu'],
    Cmd: cmd,
    Labels: {
      'com.chainforger.managed': 'network-node',
      'com.chainforger.network-id': networkRecord.networkId,
      'com.chainforger.role': node.role,
      'com.chainforger.node-id': node.nodeId
    },
    ExposedPorts: exposedPorts,
    HostConfig: {
      PortBindings: portBindings,
      Mounts: [{ Type: 'volume', Source: networkRecord.dataVolume, Target: VOLUME_PATH }],
      NetworkMode: networkName,
      RestartPolicy: { Name: 'no' }
    },
    NetworkingConfig: {
      EndpointsConfig: {
        [networkName]: {
          IPAMConfig: nodeIp ? { IPv4Address: nodeIp } : {}
        }
      }
    }
  };
}

function bootnodes(nodes, currentNode) {
  const firstValidator = nodes.find((node) => node.role === 'validator');
  if (!firstValidator || firstValidator.containerName === currentNode.containerName) return null;
  return nodeEnode(firstValidator);
}

function gethCommand(networkRecord, nodes, node) {
  const cmd = [
    '--config', `${node.dataPath}/config.toml`,
    '--datadir', node.dataPath,
    '--networkid', String(networkRecord.chainId),
    '--port', '30303',
    '--nodekey', `${node.dataPath}/nodekey`,
    '--nodiscover',
    '--syncmode', 'full',
    '--miner.gaslimit', String(networkRecord.gasParameters?.blockGasLimit || 30000000),
    '--miner.gasprice', '1'
  ];
  const peers = bootnodes(nodes, node);
  if (peers) cmd.push('--bootnodes', peers);
  if (node.role === 'validator') {
    cmd.push(
      '--unlock', node.address,
      '--password', PASSWORD_FILE,
      '--mine',
      '--miner.etherbase', node.address
    );
  } else {
    cmd.push(
      '--http',
      '--http.addr', '0.0.0.0',
      '--http.port', '8545',
      '--http.api', 'eth,net,web3,txpool',
      '--http.corsdomain', '*',
      '--http.vhosts', '*'
    );
  }
  return cmd;
}

async function initializeVolume(
  networkManager,
  networkRecord,
  runtime,
  image,
  topology,
  volumeCreated
) {
  if (volumeCreated && networkRecord.topologyVersion) {
    throw new Error('The persisted Docker topology volume is missing; refusing to silently replace its chain state.');
  }

  const gasLimit = networkRecord.gasParameters?.blockGasLimit || '30000000';
  const nodes = [...topology.validators, topology.rpcNode];
  let commands;
  if (topology.password) {
    const signers = topology.validators.map((node) => node.address);
    const genesis = GenesisGenerator.generateGenesis({
      chainId: networkRecord.chainId,
      consensus: networkRecord.consensus,
      blockTime: networkRecord.blockTime || 2,
      gasLimit,
      baseFee: BigInt(networkRecord.gasParameters?.baseFee ?? 1) * 1000000000n,
      signerBalance: BigInt(networkRecord.nativeCurrency?.faucetInitialFunding ?? 10000) * 10n ** 18n,
      signers
    });
    commands = [
      `mkdir -p ${VOLUME_PATH}`,
      encodedFileCommand('genesis.json', JSON.stringify(genesis)),
      encodedFileCommand('password.txt', `${topology.password}\n`)
    ];

    for (const node of nodes) {
      commands.push(`mkdir -p ${shellValue(`${node.dataPath}/keystore`)}`);
      commands.push(encodedFileCommand(
        `${node.dataPath.replace(`${VOLUME_PATH}/`, '')}/nodekey`,
        `${node.nodePrivateKey.slice(2)}\n`
      ));
      if (node.keystore) {
        commands.push(encodedFileCommand(
          `${node.dataPath.replace(`${VOLUME_PATH}/`, '')}/keystore/${node.nodeId}.json`,
          node.keystore
        ));
      }
    }

    for (const [nodeIndex, node] of nodes.entries()) {
      commands.push(`geth --datadir ${shellValue(node.dataPath)} init ${VOLUME_PATH}/genesis.json`);
      const staticNodes = nodes
        .filter((peer, peerIndex) => peerIndex < nodeIndex)
        .map(nodeEnode);
      const config = `[Node.P2P]\nStaticNodes = [${staticNodes.map((peer) => JSON.stringify(peer)).join(',')}]\n`;
      commands.push(encodedFileCommand(
        `${node.dataPath.replace(`${VOLUME_PATH}/`, '')}/config.toml`,
        config
      ));
    }
    commands.push(`touch ${VOLUME_PATH}/.chainforger-initialized`);
  } else {
    commands = [`test -f ${VOLUME_PATH}/.chainforger-initialized`];
  }
  const initContainer = await createContainer(networkManager.docker, {
    Image: image,
    name: `chainforger-${networkRecord.networkId}-init-${Date.now()}`,
    Entrypoint: ['/bin/sh', '-c'],
    Cmd: [commands.join(' && ')],
    Labels: {
      'com.chainforger.managed': 'network-init',
      'com.chainforger.network-id': networkRecord.networkId
    },
    HostConfig: {
      Mounts: [{ Type: 'volume', Source: networkRecord.dataVolume, Target: VOLUME_PATH }]
    }
  }, image, networkManager, networkRecord.networkId);

  try {
    await initContainer.start();
    const result = await initContainer.wait();
    if (result?.StatusCode !== 0) {
      throw new Error(`Topology initialization container exited with code ${result?.StatusCode}.`);
    }
  } finally {
    await initContainer.remove({ force: true }).catch(() => {});
  }
}

async function spawnDockerContainer(networkManager, networkRecord, { dockerImage, networkName } = {}) {
  try {
    await networkManager.docker.ping();
  } catch (err) {
    throw new Error(`Docker daemon unavailable: ${err.message}`);
  }

  const runtime = runtimeFor(networkRecord);
  const image = dockerImage || runtime.image;
  if (dockerImage && dockerImage !== runtime.image) {
    throw new Error(`${runtime.client} ${runtime.consensus} requires the supported image "${runtime.image}".`);
  }
  const requestedPort = Number(networkRecord.port);
  const assignedPort = await findAvailablePort(requestedPort);
  networkRecord.port = assignedPort;
  networkRecord.directRpcUrl = `http://${process.env.DOCKER_RPC_HOST || '127.0.0.1'}:${assignedPort}`;
  if (assignedPort !== requestedPort) {
    networkManager.appendLog(
      networkRecord.networkId,
      'stdout',
      `Using available RPC port ${assignedPort}; requested port ${requestedPort} is already occupied.`
    );
  }
  const volumeCreated = await ensureNetworkVolume(networkManager.docker, networkRecord);
  const initialTopology = await prepareTopology(networkRecord, runtime);
  const publicNodes = networkRecord.topology.nodes;
  const bridgeDetails = await networkManager.docker.getNetwork(networkName).inspect();
  const subnet = bridgeDetails.IPAM?.Config?.find((config) => config.Subnet?.includes('.'))?.Subnet;
  if (!subnet) throw new Error(`Docker bridge "${networkName}" did not provide an IPv4 subnet.`);
  const nodeIps = bridgeNodeIps(subnet, publicNodes.length);
  const topologyNodes = [...initialTopology.validators, initialTopology.rpcNode];
  for (const [index, node] of publicNodes.entries()) {
    node.containerIp = nodeIps[index];
    topologyNodes[index].containerIp = nodeIps[index];
  }
  await initializeVolume(
    networkManager,
    networkRecord,
    runtime,
    image,
    initialTopology,
    volumeCreated
  );
  networkRecord.topologyVersion = 1;
  if (typeof networkManager.persistNetworkRecord === 'function') {
    await networkManager.persistNetworkRecord(
      networkRecord,
      {
        _id: networkRecord.creatorId,
        id: networkRecord.creatorId,
        companyName: networkRecord.companyName,
        apiKey: networkRecord.apiKey
      }
    ).catch((err) => {
      throw new Error(`Could not persist the initialized topology: ${err.message}`, { cause: err });
    });
  }

  const createdContainers = [];
  networkRecord.containers = [];
  try {
    for (const [index, node] of publicNodes.entries()) {
      const cmd = gethCommand(networkRecord, publicNodes, node);
      const container = await createContainer(
        networkManager.docker,
        containerOptions(networkRecord, networkName, runtime, image, node, cmd, nodeIps[index]),
        image,
        networkManager,
        networkRecord.networkId
      );
      createdContainers.push(container);
      await container.start();
      networkRecord.containers.push(container);
      node.containerId = container.id;
      node.containerIp = nodeIps[index];
      attachContainerLogs(networkManager, networkRecord, node, container);
    }

    networkRecord.container = networkRecord.containers.at(-1);
    networkRecord.containerId = publicNodes.find((node) => node.role === 'gateway')?.containerId || null;
    networkRecord.topologyVersion = 1;
    networkRecord.topology = publicTopology(networkRecord.topology);
    await waitForRpc(networkRecord);
  } catch (err) {
    for (const container of createdContainers.reverse()) {
      await container.stop({ t: 2 }).catch(() => {});
      await container.remove({ force: true }).catch(() => {});
    }
    throw err;
  }
}

async function repairDockerTopology(networkManager, networkRecord, containers) {
  const runtime = runtimeFor(networkRecord);
  persistedTopology(networkRecord);
  const volume = await networkManager.docker.getVolume(networkRecord.dataVolume).inspect();
  if (volume.Labels?.['com.chainforger.managed'] !== 'network-state' ||
      volume.Labels?.['com.chainforger.network-id'] !== networkRecord.networkId) {
    throw new Error(`Docker volume "${networkRecord.dataVolume}" is not owned by network "${networkRecord.networkId}".`);
  }
  const bridge = await inspectNetworkBridge(networkManager.docker, networkRecord);
  const nodes = networkRecord.topology.nodes;
  const matches = [];
  for (const node of nodes) {
    const match = containers.find((container) =>
      (node.containerId && container.Id === node.containerId) ||
      container.Names?.some((name) => name.replace(/^\//, '') === node.containerName)
    );
    if (!match) {
      matches.push(null);
      continue;
    }
    const container = networkManager.docker.getContainer(match.Id);
    const details = await container.inspect();
    const labels = details.Config?.Labels || {};
    if (labels['com.chainforger.managed'] !== 'network-node' ||
        labels['com.chainforger.network-id'] !== networkRecord.networkId ||
        labels['com.chainforger.node-id'] !== node.nodeId ||
        labels['com.chainforger.role'] !== node.role ||
        details.Name?.replace(/^\//, '') !== node.containerName ||
        details.HostConfig?.NetworkMode !== bridge.Name ||
        !details.Mounts?.some((mount) => mount.Name === networkRecord.dataVolume && mount.Destination === VOLUME_PATH)) {
      throw new Error(`Docker container "${node.containerName}" is not an owned node of network "${networkRecord.networkId}".`);
    }
    if (details.State?.Running && !bridge.Containers?.[details.Id]) {
      throw new Error(`Docker container "${node.containerName}" is not attached to its deployment bridge.`);
    }
    matches.push({ container, details });
  }
  const expectedIds = new Set(matches.filter(Boolean).map(({ details }) => details.Id));
  if (Object.keys(bridge.Containers || {}).some((id) => !expectedIds.has(id))) {
    throw new Error(`Docker bridge "${bridge.Name}" has unexpected attached containers.`);
  }
  const subnet = bridge.IPAM?.Config?.find((config) => config.Subnet?.includes('.'))?.Subnet;
  if (!subnet) throw new Error(`Docker bridge "${bridge.Name}" did not provide an IPv4 subnet.`);
  const nodeIps = bridgeNodeIps(subnet, nodes.length);
  for (const [index, node] of nodes.entries()) {
    let match = matches[index];
    if (match) {
      if (!match.details.State?.Running) await match.container.start();
    } else {
      const container = await createContainer(
        networkManager.docker,
        containerOptions(networkRecord, bridge.Name, runtime, runtime.image, node,
          gethCommand(networkRecord, nodes, node), node.containerIp || nodeIps[index]),
        runtime.image, networkManager, networkRecord.networkId
      );
      try {
        await container.start();
      } catch (err) {
        await container.remove({ force: true });
        throw err;
      }
      attachContainerLogs(networkManager, networkRecord, node, container);
      match = { container };
      matches[index] = match;
    }
    node.containerId = match.container.id;
  }
  networkRecord.containers = matches.map(({ container }) => container);
  const gateway = nodes.find((node) => node.role === 'gateway');
  networkRecord.containerId = gateway.containerId;
  networkRecord.container = networkManager.docker.getContainer(gateway.containerId);
  networkRecord.validatorNodes = nodes.filter((node) => node.role === 'validator');
  await networkManager.persistNetworkRecord(networkRecord, {
    id: networkRecord.creatorId,
    companyName: networkRecord.companyName,
    apiKey: networkRecord.apiKey
  });
  await waitForRpc(networkRecord);
}

module.exports = {
  spawnDockerContainer,
  repairDockerTopology,
  runtimeFor,
  validatorCount,
  gethCommand
};
