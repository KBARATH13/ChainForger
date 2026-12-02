const {
  spawnAnvilProcess,
  isAnvilRunningAt,
  getRpcStatePath,
  saveAnvilSnapshot
} = require('./publicNetwork');
const { spawnDockerContainer: spawnDockerPrivate, repairDockerTopology } = require('./privateNetwork');
const { spawnDockerContainer: spawnDockerConsortium } = require('./consortiumNetwork');
const { ensureNetworkBridge, removeNetworkBridge } = require('./networkBridges');
const { ensureContracts } = require('./contractDeployment');
const { retainNetworkVolume, retainAnvilState } = require('./networkVolumes');
const { exec } = require('child_process');
const { randomUUID } = require('crypto');
const fs = require('fs');
const path = require('path');
const net = require('net');
const Docker = require('dockerode');
const Deployment = require('../models/Deployment');
const indexer = require('./indexer');
const { normalizeNetworkOptions } = require('./networkCapabilities');

function getDirectRpcUrl(type, port) {
  const host = type === 'anvil' ? '127.0.0.1' : (process.env.DOCKER_RPC_HOST || '127.0.0.1');
  return `http://${host}:${port}`;
}

function badRequest(message) {
  const err = new Error(message);
  err.statusCode = 400;
  return err;
}

function inferLegacyDeploymentMethod(network) {
  const category = network.templateCategory || 'public';
  const defaultChainId = { public: [31337, 31338], private: [1337], consortium: [2026] }[category] || [];
  const hasDefaultIdentity =
    defaultChainId.includes(Number(network.chainId)) &&
    Number(network.participantCount || 1) === 1 &&
    Number(network.validatorSignerCount || 1) === 1 &&
    (network.nativeCurrency?.symbol || 'CFE') === 'CFE';

  if (!hasDefaultIdentity) return 'advanced';
  if (category !== 'public') {
    return network.tokenSettings?.enabled === false && network.nftSettings?.enabled === false
      ? 'quick'
      : 'advanced';
  }
  return (network.tokenSettings?.enabled !== false) &&
    (network.tokenSettings?.symbol || 'CFG') === 'CFG' &&
    (network.nftSettings?.enabled !== false) &&
    (network.nftSettings?.symbol || 'EPOA') === 'EPOA'
      ? 'quick'
      : 'advanced';
}

class NetworkManager {
  constructor() {
    this.activeNetworks = new Map();
    this.deploymentsInProgress = new Set();
    this.statesDir = process.env.STATES_DIR || path.resolve(process.cwd(), 'states');

    // Ensure state persistence directory exists
    try {
      if (!fs.existsSync(this.statesDir)) {
        fs.mkdirSync(this.statesDir, { recursive: true });
      }
    } catch (err) {
      console.warn(`[NetworkManager] Could not initialize statesDir (${this.statesDir}):`, err.message);
    }

    this.docker = new Docker(
      process.env.DOCKER_HOST
        ? { host: process.env.DOCKER_HOST }
        : process.platform === 'win32'
        ? { socketPath: '//./pipe/docker_engine' }
        : { socketPath: '/var/run/docker.sock' }
    );

    this.setupExitHandlers();
  }

  setupExitHandlers() {
    const cleanup = async () => {
      console.log('\n[NetworkManager] Cleaning up active networks before shutdown...');
      const stopPromises = [];
      for (const [networkId] of this.activeNetworks.entries()) {
        stopPromises.push(
          this.stopNetwork(networkId, { preserveAutoStart: true }).catch(err =>
            console.error(`[NetworkManager] Failed to stop network ${networkId} during exit:`, err.message)
          )
        );
      }
      await Promise.all(stopPromises);
    };

    process.on('SIGINT', async () => {
      await cleanup();
      process.exit(0);
    });

    process.on('SIGTERM', async () => {
      await cleanup();
      process.exit(0);
    });
  }

  appendLog(networkId, stream, message) {
    const network = this.activeNetworks.get(networkId);
    if (!network) return;

    const logEntry = {
      timestamp: new Date().toISOString(),
      stream,
      message: message.trim()
    };

    if (logEntry.message.length > 0) {
      network.logs.push(logEntry);
      if (network.logs.length > 500) network.logs.shift();
    }
  }

  checkPortAvailable(port) {
    return new Promise((resolve) => {
      const server = net.createServer();
      server.once('error', (err) => {
        if (err.code === 'EADDRINUSE') {
          resolve(false);
        } else {
          resolve(true);
        }
      });
      server.once('listening', () => {
        server.close(() => resolve(true));
      });
      server.listen(port, '0.0.0.0');
    });
  }

  getAvailableChainId(requestedChainId, networkId = null, templateCategory = 'public') {
    const usedChainIds = new Set();
    if (templateCategory === 'public') {
      usedChainIds.add(31337);
    }
    for (const [activeNetworkId, network] of this.activeNetworks) {
      if (activeNetworkId !== networkId &&
          ['running', 'starting', 'stopped'].includes(network.status) &&
          Number.isSafeInteger(Number(network.chainId))) {
        usedChainIds.add(Number(network.chainId));
      }
    }

    let chainId = Number(requestedChainId);
    while (usedChainIds.has(chainId)) chainId += 1;
    return chainId;
  }

  /**
   * Calculate active network counts and remaining quota per user
   * Policy: 3 Public, 3 Private, 3 Consortium = 9 Total Ceiling
   */
  getUserQuota(user) {
    const ownerId = user?.workspaceOwnerId ||
      (user?.tier === 'tier2_owner' ? (user?._id || user?.id) : null);

    const counts = {
      public: 0,
      private: 0,
      consortium: 0,
      total: 0
    };
    let activeQuickDeployment = null;

    for (const net of this.activeNetworks.values()) {
      const match = ownerId && net.workspaceOwnerId &&
        String(net.workspaceOwnerId) === String(ownerId);

      if (match && (net.status === 'running' || net.status === 'starting')) {
        const cat = (net.templateCategory || 'public').toLowerCase();
        if (counts[cat] !== undefined) {
          counts[cat]++;
        }
        counts.total++;
        if (!activeQuickDeployment && net.deploymentMethod === 'quick') {
          activeQuickDeployment = {
            networkId: net.networkId,
            templateCategory: net.templateCategory
          };
        }
      }
    }

    return {
      used: counts,
      limits: {
        public: 3,
        private: 3,
        consortium: 3,
        total: 9
      },
      remaining: {
        public: Math.max(0, 3 - counts.public),
        private: Math.max(0, 3 - counts.private),
        consortium: Math.max(0, 3 - counts.consortium),
        total: Math.max(0, 9 - counts.total)
      },
      activeQuickDeployment
    };
  }

  /**
   * Enforce strict 3/category and 9/total network quota
   */
  assertUserWithinQuota(user, category = 'public') {
    if (user?.role === 'admin') {
      return; // Admin auditor is exempt
    }

    const { used, limits } = this.getUserQuota(user);
    const cat = (category || 'public').toLowerCase();

    if (used.total >= limits.total) {
      const err = new Error(`Quota limit reached: You have reached the maximum total quota of ${limits.total} active networks across all categories (3 Public, 3 Private, 3 Consortium). To deploy a new network, please stop an unused network or delete an existing network from your Active Networks dashboard.`);
      err.code = 'QUOTA_EXCEEDED';
      err.statusCode = 403;
      throw err;
    }

    if (used[cat] !== undefined && used[cat] >= limits[cat]) {
      const catName = cat.charAt(0).toUpperCase() + cat.slice(1);
      const err = new Error(`Quota limit reached: You have reached the maximum allowed limit of ${limits[cat]} active ${catName} networks. You cannot create more than 3 ${catName} networks regardless of unused slots in other network types. To deploy another ${catName} network, please stop an unused ${catName} network or delete an existing ${catName} network from your Active Networks dashboard.`);
      err.code = 'CATEGORY_QUOTA_EXCEEDED';
      err.statusCode = 403;
      throw err;
    }
  }

  async persistNetworkRecord(network, user) {
    if (!Deployment.db || Deployment.db.readyState !== 1 || !user) return;

    await Deployment.findOneAndUpdate(
      { networkId: network.networkId },
      {
        networkId: network.networkId,
        deploymentMethod: network.deploymentMethod,
        templateCategory: network.templateCategory,
        type: network.type,
        consensus: network.consensus,
        port: network.port,
        chainId: network.chainId,
        blockTime: network.blockTime,
        rpcUrl: network.rpcUrl,
        containerId: network.containerId,
        topology: network.topology,
        topologyVersion: network.topologyVersion,
        dataVolume: network.dataVolume,
        creator: user._id || user.id,
        workspaceOwnerId: network.workspaceOwnerId,
        companyName: network.companyName,
        apiKey: network.apiKey,
        participantCount: network.participantCount,
        validatorSignerCount: network.validatorSignerCount,
        validatorNodes: network.validatorNodes,
        nativeCurrency: network.nativeCurrency,
        tokenSettings: network.tokenSettings,
        nftSettings: network.nftSettings,
        contractAddresses: network.contractAddresses,
        gasParameters: network.gasParameters,
        interopRules: network.interopRules,
        statePath: network.statePath,
        status: network.status,
        autoStart: network.autoStart,
        error: network.error
      },
      { upsert: true, returnDocument: 'after' }
    );
  }

  async deployNetwork(options) {
    options = normalizeNetworkOptions(options);
    const {
      networkId,
      deploymentMethod = 'advanced',
      templateCategory = 'public',
      type = 'anvil',
      consensus = 'clique',
      port = 8545,
      chainId: requestedChainId = 31338,
      blockTime = 0,
      participantCount = 1,
      validatorSignerCount,
      validatorNodes = [],
      nativeCurrency = { name: 'Ethereum', symbol: 'ETH', faucetInitialFunding: 10000 },
      tokenSettings = {},
      nftSettings = {},
      gasParameters = {},
      interopRules = {},
      dockerImage,
      user,
      auditVaultAddress,
      contractAddresses
    } = options;

    if (!networkId) throw badRequest('networkId is required.');
    if (!/^[a-z0-9](?:[a-z0-9-]{0,62})$/.test(networkId)) {
      throw badRequest('networkId must contain 1-63 lowercase letters, numbers, or hyphens and start with a letter or number.');
    }
    if (!Number.isSafeInteger(Number(requestedChainId)) || Number(requestedChainId) < 1) {
      throw badRequest('chainId must be a positive safe integer.');
    }
    if (!['quick', 'advanced'].includes(deploymentMethod)) {
      throw badRequest('deploymentMethod must be quick or advanced.');
    }
    if (!['public', 'private', 'consortium'].includes(templateCategory)) {
      throw badRequest('templateCategory must be public, private, or consortium.');
    }
    if (!options.reuseExisting && deploymentMethod === 'quick') {
      const activeQuickDeployment = this.getUserQuota(user).activeQuickDeployment;
      if (activeQuickDeployment) {
        const err = new Error(
          `Quick deployment "${activeQuickDeployment.networkId}" is already running. Stop that network before starting another quick public, private, or consortium deployment. Advanced deployments may continue independently.`
        );
        err.statusCode = 409;
        err.code = 'QUICK_DEPLOYMENT_ACTIVE';
        throw err;
      }
    }
    if ((type === 'docker' || type === 'geth') &&
        (!Deployment.db || Deployment.db.readyState !== 1)) {
      throw new Error('MongoDB is required to persist Docker network volume metadata.');
    }
    if (!options.reuseExisting && Deployment.db && Deployment.db.readyState === 1 &&
        await Deployment.exists({ networkId })) {
      throw new Error(`Network with id "${networkId}" already exists.`);
    }

    // 1. Strict Quota Enforcement (3 per category, 9 total)
    if (!options.reuseExisting && user?.role !== 'admin') {
      await this.resolveWorkspaceOwners();
    }
    if (!options.reuseExisting) {
      this.assertUserWithinQuota(user, templateCategory);
    }

    // 2. Prevent duplicate active ID
    if (this.activeNetworks.has(networkId)) {
      const existing = this.activeNetworks.get(networkId);
      if (!options.reuseExisting || existing.status === 'running' || existing.status === 'starting') {
        throw new Error(`Network with id "${networkId}" already exists or is active.`);
      }
    }

    const chainId = options.reuseExisting
      ? Number(requestedChainId)
      : this.getAvailableChainId(requestedChainId, networkId, templateCategory);
    if (chainId !== Number(requestedChainId) && !options.reuseExisting) {
      console.log(
        `[NetworkManager] Assigned chain ID ${chainId} to "${networkId}" because ${requestedChainId} is already used.`
      );
    }

    const gatewayPort = process.env.PORT || 4000;
    const statePath = options.statePath || path.join(this.statesDir, `${networkId}.json`);
    const virtualRpcUrl = `http://127.0.0.1:${gatewayPort}/api/rpc/${networkId}`;
    const directRpcUrl = getDirectRpcUrl(type, port);

    const networkRecord = {
      networkId,
      deploymentMethod,
      templateCategory,
      type,
      consensus,
      port: Number(port),
      chainId,
      rpcUrl: virtualRpcUrl,
      directRpcUrl,
      status: 'starting',
      statePath,
      participantCount: Number(participantCount),
      validatorSignerCount: validatorSignerCount === undefined
        ? Number(participantCount)
        : Number(validatorSignerCount),
      validatorNodes,
      blockTime: Number(blockTime),
      nativeCurrency,
      tokenSettings,
      nftSettings,
      contractAddresses: contractAddresses || {},
      autoStart: true,
      gasParameters,
      interopRules,
      creatorId: user?._id || user?.id,
      workspaceOwnerId: options.workspaceOwnerId || user?.workspaceOwnerId ||
        (user?.tier === 'tier2_owner' ? (user._id || user.id) : undefined),
      companyName: user?.companyName || 'Default Org',
      apiKey: user?.apiKey,
      auditVaultAddress,
      dockerImage,
      logs: [],
      process: null,
      container: null,
      containerId: null,
      containers: [],
      topology: options.topology,
      topologyVersion: Number(options.topologyVersion || 0),
      dataVolume: type === 'docker' || type === 'geth'
        ? (options.dataVolume || `chainforger-network-${randomUUID()}`)
        : undefined,
      isVirtualSlice: false,
      createdAt: options.createdAt ? new Date(options.createdAt).toISOString() : new Date().toISOString(),
      error: null
    };

    this.activeNetworks.set(networkId, networkRecord);
    this.deploymentsInProgress.add(networkId);

    let bridgeReady = false;
    try {
      await this.persistNetworkRecord(networkRecord, user);

      if (type === 'anvil') {
        // Each public deployment owns an isolated Anvil process and state file.
        await spawnAnvilProcess(this, networkRecord, { blockTime });
        if (networkRecord.stateWasRebuilt) {
          networkRecord.contractAddresses = {};
          networkRecord.error =
            `The malformed original state was preserved, but this run started from fresh state. ${networkRecord.error || ''}`.trim();
        }
        try {
          networkRecord.contractAddresses = await ensureContracts(networkRecord);
        } catch (contractErr) {
          const stateDirectory = path.dirname(networkRecord.statePath);
          const statePrefix = `${path.basename(networkRecord.statePath)}.incompatible-`;
          let hasQuarantine = false;
          try {
            hasQuarantine = (await fs.promises.readdir(stateDirectory))
              .some((entry) => entry.startsWith(statePrefix));
          } catch (readErr) {
            if (readErr.code !== 'ENOENT') throw readErr;
          }
          if (!hasQuarantine || !/has no code on the restored chain/i.test(contractErr.message)) {
            throw contractErr;
          }
          this.appendLog(
            networkId,
            'stderr',
            `Recovered fresh-state chain "${networkId}" has no code at its saved contract addresses. Redeploying configured contracts; the incompatible original state remains preserved.`
          );
          networkRecord.contractAddresses = {};
          networkRecord.contractAddresses = await ensureContracts(networkRecord);
        }
      } else if (type === 'docker' || type === 'geth') {
        const category = templateCategory;
        const networkName = await ensureNetworkBridge(this.docker, networkRecord);
        bridgeReady = true;
        const spawnFn = category === 'private' ? spawnDockerPrivate : spawnDockerConsortium;
        await spawnFn(this, networkRecord, { dockerImage, isGeth: type === 'geth', networkName });
      } else {
        throw new Error(`Unsupported network type "${type}". Supported types: anvil, docker, geth.`);
      }

      networkRecord.status = 'running';
      if (networkRecord.quarantinedStatePath) {
        networkRecord.error = `Original Anvil state was incompatible and preserved at ${networkRecord.quarantinedStatePath}.`;
      }
      this.appendLog(
        networkId,
        'stdout',
        `Network "${networkId}" (${templateCategory}/${type}/${consensus}) running. Virtual RPC: ${virtualRpcUrl} (Direct: ${directRpcUrl}, Chain ID: ${chainId}). State: ${statePath}`
      );

      await this.persistNetworkRecord(networkRecord, user);

      const vaultAddress = networkRecord.contractAddresses.auditVault || auditVaultAddress;
      indexer.startIndexing(networkId, networkRecord.directRpcUrl || networkRecord.rpcUrl, vaultAddress);

      return this.serializeNetwork(networkRecord);
    } catch (err) {
      if ((networkRecord.type === 'anvil' && networkRecord.process) ||
          ((networkRecord.type === 'docker' || networkRecord.type === 'geth') &&
           (networkRecord.container || networkRecord.containerId || networkRecord.containers?.length))) {
        await this.stopNetwork(networkId, { preserveAutoStart: true }).catch((stopErr) => {
          console.error(`[NetworkManager] Could not stop failed network "${networkId}":`, stopErr.message);
        });
      }
      if (bridgeReady) {
        await removeNetworkBridge(this.docker, networkRecord).catch((cleanupErr) => {
          console.error(`[NetworkManager] Could not remove bridge for failed network "${networkId}":`, cleanupErr.message);
        });
      }
      networkRecord.status = 'failed';
      networkRecord.error = err.message;
      this.appendLog(networkId, 'stderr', `Failed to start network: ${err.message}`);
      try {
        networkRecord.autoStart = false;
        await this.persistNetworkRecord(networkRecord, user);
      } catch (persistErr) {
        console.error(`[NetworkManager] Could not persist failed deployment "${networkId}":`, persistErr.message);
      }
      throw err;
    } finally {
      this.deploymentsInProgress.delete(networkId);
    }
  }

  async stopNetwork(networkId, { preserveAutoStart = false } = {}) {
    const network = this.activeNetworks.get(networkId);
    if (!network) throw new Error(`Network "${networkId}" not found.`);

    indexer.stopIndexing(networkId);

    const hasDockerContainer = (network.type === 'docker' || network.type === 'geth') &&
      (network.container || network.containerId || network.containers?.length ||
        network.topology?.nodes?.some((node) => node.containerId));
    if (network.status === 'stopped' && !hasDockerContainer) {
      if (network.type === 'docker' || network.type === 'geth') {
        await removeNetworkBridge(this.docker, network);
      }
      if (!preserveAutoStart) {
        network.autoStart = false;
        if (Deployment.db && Deployment.db.readyState === 1) {
          await Deployment.findOneAndUpdate({ networkId }, { autoStart: false });
        }
      }
      return { networkId, status: 'stopped', message: 'Network was already stopped.' };
    }

    if (network.type === 'anvil') {
      if (network.process && !network.process.killed && network.process.exitCode === null) {
        await saveAnvilSnapshot(network);
      }
      network.status = 'stopped';
      this.appendLog(networkId, 'stdout', `Public network "${networkId}" stopped.`);

      const dedicatedProcess = network.process;
      const pid = dedicatedProcess?.pid;
      if (pid && !dedicatedProcess.killed && dedicatedProcess.exitCode === null) {
        if (process.platform === 'win32') {
          await new Promise(resolve => exec(`taskkill /pid ${pid} /T /F`, () => resolve()));
        } else {
          try {
            dedicatedProcess.kill('SIGTERM');
          } catch (err) {
            this.appendLog(networkId, 'stderr', `Error stopping Anvil process: ${err.message}`);
          }
        }
      }
      network.process = null;
      this.appendLog(networkId, 'stdout', `Dedicated Anvil process for "${networkId}" terminated.`);
    } else if (hasDockerContainer) {
      const containers = new Map();
      for (const container of network.containers || []) {
        if (container) containers.set(container.id || `object-${containers.size}`, container);
      }
      for (const node of network.topology?.nodes || []) {
        if (node.containerId) containers.set(node.containerId, this.docker.getContainer(node.containerId));
      }
      if (network.containerId) {
        containers.set(network.containerId, network.container || this.docker.getContainer(network.containerId));
      } else if (network.container && !network.containers?.includes(network.container)) {
        containers.set(`object-${containers.size}`, network.container);
      }
      try {
        for (const container of Array.from(containers.values()).reverse()) {
          try {
            await container.stop({ t: 3 });
          } catch (err) {
            if (err.statusCode !== 304 && err.statusCode !== 404) throw err;
          }
          try {
            await container.remove({ force: true });
          } catch (err) {
            if (err.statusCode !== 404) throw err;
          }
        }
      } catch (dockerErr) {
        this.appendLog(networkId, 'stderr', `Error stopping Docker topology: ${dockerErr.message}`);
        throw new Error(`Could not stop and remove the network container: ${dockerErr.message}`, { cause: dockerErr });
      }
      network.container = null;
      network.containerId = null;
      network.containers = [];
      for (const node of network.topology?.nodes || []) node.containerId = null;
      network.status = 'stopped';
      this.appendLog(networkId, 'stdout', `Docker topology containers stopped and removed.`);
    } else {
      network.status = 'stopped';
    }

    let bridgeError;
    if (network.type === 'docker' || network.type === 'geth') {
      try {
        await removeNetworkBridge(this.docker, network);
      } catch (err) {
        bridgeError = err;
        this.appendLog(networkId, 'stderr', `Could not remove network bridge: ${err.message}`);
      }
    }

    if (!preserveAutoStart) {
      network.autoStart = false;
    }

    try {
      if (Deployment.db && Deployment.db.readyState === 1) {
        const update = { status: 'stopped' };
        if (network.type === 'docker' || network.type === 'geth') {
          update.containerId = null;
          update.topology = network.topology;
        }
        if (!preserveAutoStart) update.autoStart = false;
        await Deployment.findOneAndUpdate({ networkId }, update);
      }
    } catch (dbErr) {
      console.warn(`[NetworkManager] Could not persist stopped status for ${networkId}:`, dbErr.message);
    }

    if (bridgeError) {
      throw new Error(`Network stopped but its Docker bridge could not be removed: ${bridgeError.message}`, { cause: bridgeError });
    }
    return { networkId, status: 'stopped', message: `Network "${networkId}" stopped successfully.` };
  }

  async restartNetwork(networkId) {
    const network = this.activeNetworks.get(networkId);
    if (!network) throw new Error(`Network "${networkId}" not found.`);
    if (network.status === 'starting') {
      throw new Error(`Network "${networkId}" is still starting.`);
    }
    if ((network.type === 'docker' || network.type === 'geth') && !network.topologyVersion) {
      throw new Error('This legacy Docker deployment cannot be restarted by the multi-node runtime. Its existing container and chain state were preserved.');
    }

    await this.stopNetwork(networkId);
    return this.deployNetwork({
      ...network,
      reuseExisting: true,
      user: {
        id: network.creatorId,
        companyName: network.companyName,
        apiKey: network.apiKey
      }
    });
  }

  async deleteNetwork(networkId) {
    const network = this.activeNetworks.get(networkId);
    if (!network) {
      throw new Error(`Network "${networkId}" not found.`);
    }
    if (this.deploymentsInProgress.has(networkId)) {
      throw new Error(`Network "${networkId}" is currently being deployed or repaired.`);
    }

    if ((network.dataVolume || network.type === 'anvil') &&
        (!Deployment.db || Deployment.db.readyState !== 1)) {
      throw new Error('MongoDB is required to retain network state for one month.');
    }
    this.deploymentsInProgress.add(networkId);
    try {
      await this.stopNetwork(networkId);
      let retainedUntil = network.dataVolume ? await retainNetworkVolume(network) : null;
      if (network.type === 'anvil' && network.statePath) {
        retainedUntil = await retainAnvilState(network, this.statesDir);
      }
      if (Deployment.db && Deployment.db.readyState === 1) {
        await Deployment.deleteOne({ networkId });
      }
      this.activeNetworks.delete(networkId);
      return {
        networkId,
        status: 'deleted',
        message: `Network "${networkId}" deleted successfully.`,
        ...(retainedUntil ? { retainedUntil: retainedUntil.toISOString() } : {})
      };
    } finally {
      this.deploymentsInProgress.delete(networkId);
    }
  }

  async getDockerContainers() {
    // 1. Try Dockerode API
    try {
      const containers = await this.docker.listContainers({ all: true });
      if (Array.isArray(containers)) return containers;
    } catch (_) {}

    // 2. Fallback to docker CLI (robust across Windows named pipe permissions)
    try {
      const stdout = await new Promise((resolve, reject) => {
        exec('docker ps -a --format "{{json .}}"', { windowsHide: true }, (err, out) => {
          if (err) return reject(err);
          resolve(out);
        });
      });

      if (stdout && stdout.trim()) {
        const lines = stdout.trim().split(/\r?\n/).filter(Boolean);
        const parsed = lines.map((line) => {
          try {
            const raw = JSON.parse(line);
            return {
              Id: raw.ID || raw.Id,
              Names: raw.Names ? (Array.isArray(raw.Names) ? raw.Names : [raw.Names]) : [],
              State: (raw.State || raw.Status || '').toLowerCase().includes('up') ? 'running' : 'exited',
              Status: raw.Status
            };
          } catch (_) {
            return null;
          }
        }).filter(Boolean);
        return parsed;
      }
      return [];
    } catch (_) {
      return null;
    }
  }

  async hydrateFromDatabase() {
    if (!Deployment.db || Deployment.db.readyState !== 1) return;
    try {
      const records = await Deployment.find();
      for (const rec of records) {
        if (!this.activeNetworks.has(rec.networkId)) {
          this.activeNetworks.set(rec.networkId, {
            networkId: rec.networkId,
            deploymentMethod: (typeof rec.$isDefault !== 'function' ||
              rec.$isDefault('deploymentMethod'))
              ? inferLegacyDeploymentMethod(rec)
              : (rec.deploymentMethod || 'advanced'),
            templateCategory: rec.templateCategory,
            type: rec.type,
            consensus: rec.consensus,
            port: rec.port,
            chainId: rec.chainId,
            rpcUrl: rec.rpcUrl,
            directRpcUrl: getDirectRpcUrl(rec.type, rec.port),
            status: rec.status,
            statePath: rec.statePath,
            participantCount: rec.participantCount,
            validatorSignerCount: rec.validatorSignerCount,
            validatorNodes: rec.validatorNodes,
            blockTime: rec.blockTime,
            nativeCurrency: rec.nativeCurrency,
            tokenSettings: rec.tokenSettings,
            nftSettings: rec.nftSettings,
            contractAddresses: rec.contractAddresses || {},
            autoStart: rec.autoStart,
            gasParameters: rec.gasParameters,
            interopRules: rec.interopRules,
            creatorId: rec.creator,
            workspaceOwnerId: rec.workspaceOwnerId,
            companyName: rec.companyName,
            apiKey: rec.apiKey,
            containerId: rec.containerId,
            containers: [],
            topology: rec.topology,
            topologyVersion: rec.topologyVersion,
            dataVolume: rec.dataVolume,
            logs: [],
            isVirtualSlice: false,
            createdAt: rec.createdAt ? rec.createdAt.toISOString() : new Date().toISOString()
          });
        }
      }
    } catch (err) {
      console.warn('[NetworkManager] DB Hydration warning:', err.message);
    }
  }

  async resumeManagedNetworks() {
    if (!Deployment.db || Deployment.db.readyState !== 1) return [];

    await this.hydrateFromDatabase();
    const records = await Deployment.find();
    const resumed = [];

    for (const record of records) {
      const shouldResume = record.autoStart === undefined || record.autoStart === null
        ? record.status === 'running' || record.status === 'starting'
        : record.autoStart;
      if (!shouldResume) continue;

      const stored = typeof record.toObject === 'function' ? record.toObject() : record;
      try {
        const legacyPublicConsensus =
          record.templateCategory === 'public' &&
          record.type === 'anvil' &&
          record.consensus !== 'instant';
        if (legacyPublicConsensus) {
          console.warn(
            `[NetworkManager] Recovering legacy Public Anvil network "${record.networkId}" by correcting consensus metadata from "${record.consensus}" to "instant"; chain state is unchanged.`
          );
        }
        const existing = this.activeNetworks.get(record.networkId);
        const isLegacyDocker = (record.type === 'docker' || record.type === 'geth') &&
          !record.topologyVersion;
        if (isLegacyDocker) {
          console.warn(`[NetworkManager] Preserving legacy Docker network "${record.networkId}" without silently migrating it.`);
          continue;
        }
        if (record.type === 'anvil' || !existing?.topology?.nodes?.some((node) => node.containerId)) {
          existing && this.activeNetworks.delete(record.networkId);
          const network = await this.deployNetwork({
            ...stored,
            reuseExisting: true,
            user: {
              _id: record.creator,
              companyName: record.companyName,
              apiKey: record.apiKey
            }
          });
          resumed.push(network.networkId);
        }
      } catch (err) {
        console.error(`[NetworkManager] Could not resume network "${record.networkId}":`, err.message);
        await Deployment.findOneAndUpdate(
          { networkId: record.networkId },
          { status: 'failed', error: err.message, autoStart: true }
        );
      }
    }

    return resumed;
  }

  async syncWithInfrastructure() {
    await this.hydrateFromDatabase();

    const containers = await this.getDockerContainers();
    const dockerAvailable = Array.isArray(containers);

    const toRestart = [];
    const toRepair = [];

    for (const [networkId, net] of this.activeNetworks.entries()) {
      if (this.deploymentsInProgress.has(networkId)) continue;
      if (net.status !== 'running' && net.status !== 'starting') continue;

      if (net.type === 'docker' || net.type === 'geth' || net.containerId) {
        if (!dockerAvailable) continue;

        const expectedNodes = net.topology?.nodes || [];
        const matches = expectedNodes.map((node) => containers.find((container) => {
          const idMatch = node.containerId && container.Id &&
            (container.Id.startsWith(node.containerId) || node.containerId.startsWith(container.Id));
          const nameMatch = container.Names?.some((name) =>
            name.replace(/^\//, '') === node.containerName
          ) && container.Labels?.['com.chainforger.managed'] === 'network-node' &&
            container.Labels?.['com.chainforger.network-id'] === networkId &&
            container.Labels?.['com.chainforger.node-id'] === node.nodeId &&
            container.Labels?.['com.chainforger.role'] === node.role;
          if (idMatch || nameMatch) node.containerId = container.Id;
          return idMatch || nameMatch;
        })).filter(Boolean);
        let completeTopology = expectedNodes.length > 0 && matches.length === expectedNodes.length;
        if (expectedNodes.length === 0 && net.containerId) {
          const legacyMatch = containers.find((container) =>
            container.Id &&
            (container.Id.startsWith(net.containerId) || net.containerId.startsWith(container.Id))
          );
          completeTopology = Boolean(legacyMatch);
          if (legacyMatch) matches.push(legacyMatch);
        }
        const topologyRunning = completeTopology && matches.every((match) => match.State === 'running');

        if (!completeTopology) {
          if (net.autoStart === false) {
            net.status = 'stopped';
          } else if (net.topologyVersion && expectedNodes.length) {
            this.deploymentsInProgress.add(networkId);
            toRepair.push(networkId);
          } else {
            toRestart.push(networkId);
          }
        } else if (!topologyRunning && net.status === 'running') {
          if (net.autoStart === false) {
            net.status = 'stopped';
            if (Deployment.db && Deployment.db.readyState === 1) {
              Deployment.findOneAndUpdate({ networkId }, { status: 'stopped' }).catch(() => {});
            }
          } else if (net.topologyVersion && expectedNodes.length) {
            this.deploymentsInProgress.add(networkId);
            toRepair.push(networkId);
          } else {
            toRestart.push(networkId);
          }
        } else {
          net.containers = matches.map((match) => this.docker.getContainer(match.Id));
        }
      } else if (net.type === 'anvil') {
        if (net.status === 'running') {
          try {
            const isAlive = await isAnvilRunningAt(net.port);
            if (!isAlive) {
              console.log(`[NetworkManager Sync] Anvil engine for "${networkId}" on port ${net.port} is down. Marking stopped.`);
              net.status = 'stopped';
              if (Deployment.db && Deployment.db.readyState === 1) {
                Deployment.findOneAndUpdate({ networkId }, { status: 'stopped' }).catch(() => {});
              }
            }
          } catch (_) {}
        }
      }
      if (net.status === 'running' && !toRestart.includes(networkId) && !toRepair.includes(networkId) &&
          !indexer.activeListeners.has(networkId)) {
        indexer.startIndexing(networkId, net.directRpcUrl, net.contractAddresses?.auditVault);
      } else if (net.status !== 'running' || toRestart.includes(networkId)) {
        indexer.stopIndexing(networkId);
      }
    }

    let repairError;
    for (const networkId of toRepair) {
      const network = this.activeNetworks.get(networkId);
      try {
        const currentContainers = await this.getDockerContainers();
        if (!Array.isArray(currentContainers)) throw new Error('Docker container inventory is unavailable during topology repair.');
        await repairDockerTopology(this, network, currentContainers);
        if (!indexer.activeListeners.has(networkId)) {
          indexer.startIndexing(networkId, network.directRpcUrl, network.contractAddresses?.auditVault);
        }
      } catch (err) {
        console.error(`[NetworkManager Sync] Could not repair "${networkId}":`, err.message);
        network.status = 'failed';
        network.error = err.message;
        repairError ||= err;
        if (Deployment.db && Deployment.db.readyState === 1) {
          try {
            await Deployment.findOneAndUpdate(
              { networkId },
              { status: 'failed', error: err.message, autoStart: true }
            );
          } catch (persistErr) {
            console.error(`[NetworkManager Sync] Could not persist repair failure for "${networkId}":`, persistErr.message);
            repairError = new AggregateError([repairError, persistErr], 'Topology repair and failure persistence failed.');
          }
        }
      } finally {
        this.deploymentsInProgress.delete(networkId);
      }
    }
    if (repairError) throw repairError;

    for (const networkId of toRestart) {
      const network = this.activeNetworks.get(networkId);
      try {
        await this.restartNetwork(networkId);
      } catch (err) {
        console.error(`[NetworkManager Sync] Could not reconcile "${networkId}":`, err.message);
        if (network) {
          network.status = 'failed';
          network.error = err.message;
          await Deployment.findOneAndUpdate(
            { networkId },
            { status: 'failed', error: err.message, autoStart: true }
          ).catch(() => {});
        }
      }
    }
  }

  getActiveNetworks(companyName = null) {
    const list = [];
    for (const network of this.activeNetworks.values()) {
      if (!companyName || network.companyName === companyName) {
        list.push(this.serializeNetwork(network));
      }
    }
    return list;
  }

  async resolveWorkspaceOwners() {
    for (const [networkId, network] of this.activeNetworks) {
      if (!network.workspaceOwnerId) {
        network.workspaceOwnerId = await indexer.resolveWorkspaceOwnerId(networkId);
      }
    }
  }

  async getNetworkForAccess(networkId) {
    let network = this.getNetwork(networkId);
    if (!network) {
      await this.hydrateFromDatabase();
      network = this.getNetwork(networkId);
    }
    if (network && !network.workspaceOwnerId) {
      const ownerId = await indexer.resolveWorkspaceOwnerId(networkId);
      const active = this.activeNetworks.get(networkId);
      if (active) active.workspaceOwnerId = ownerId;
      network.workspaceOwnerId = ownerId;
    }
    return network;
  }

  getNetwork(networkId) {
    const network = this.activeNetworks.get(networkId);
    if (!network) return null;
    return this.serializeNetwork(network);
  }

  getNetworkLogs(networkId) {
    const network = this.activeNetworks.get(networkId);
    if (!network) return null;
    return network.logs;
  }

  serializeNetwork(network) {
    const managedGasParameters = ['private', 'consortium'].includes(network.templateCategory)
      ? {
          ...(network.gasParameters || {}),
          minimumGasPriceWei: '1',
          scope: network.gasParameters?.zeroGasMode === true
            ? 'zero-base-fee-with-1-wei-minimum-gas-price'
            : 'configured-base-fee-with-1-wei-minimum-gas-price'
        }
      : network.gasParameters;
    return {
      networkId: network.networkId,
      deploymentMethod: network.deploymentMethod || 'advanced',
      templateCategory: network.templateCategory,
      type: network.type,
      consensus: network.consensus,
      port: network.port,
      chainId: network.chainId,
      blockTime: network.blockTime,
      rpcUrl: network.rpcUrl,
      directRpcUrl: network.directRpcUrl || `http://127.0.0.1:${network.port}`,
      isVirtualSlice: Boolean(network.isVirtualSlice),
      status: network.status,
      statePath: network.statePath,
      participantCount: network.participantCount,
      validatorSignerCount: network.validatorSignerCount,
      validatorNodes: network.validatorNodes,
      topology: network.topology,
      topologyVersion: network.topologyVersion,
      nativeCurrency: network.nativeCurrency,
      tokenSettings: network.tokenSettings,
      nftSettings: network.nftSettings,
      contractAddresses: network.contractAddresses,
      autoStart: network.autoStart,
      gasParameters: managedGasParameters,
      interopRules: network.interopRules,
      companyName: network.companyName,
      workspaceOwnerId: network.workspaceOwnerId ? String(network.workspaceOwnerId) : null,
      createdAt: network.createdAt,
      error: network.error,
      recentLogs: (network.logs || []).slice(-20)
    };
  }
}

module.exports = new NetworkManager();
