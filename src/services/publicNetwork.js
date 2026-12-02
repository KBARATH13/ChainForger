// Public network utilities (Anvil)
// Provides functions for resolving the Anvil executable and managing isolated Anvil processes.

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');
const net = require('net');

const DEFAULT_ANVIL_CONFIG = Object.freeze({
  chainId: 31337,
  blockTime: 2,
  balance: 10000
});

/**
 * Resolve anvil binary executable path across Windows, WSL, and Git Bash installations.
 */
function resolveAnvilExecutable() {
  if (process.env.ANVIL_PATH && process.env.ANVIL_PATH.trim().length > 0 && process.env.ANVIL_PATH.trim() !== 'anvil') {
    const customPath = process.env.ANVIL_PATH.trim();
    if (fs.existsSync(customPath)) {
      return customPath;
    }
  }

  const homeDir = os.homedir();
  const candidatePaths = [
    path.join(homeDir, '.foundry', 'bin', 'anvil.exe'),
    path.join(homeDir, '.foundry', 'bin', 'anvil'),
    path.join(homeDir, 'AppData', 'Local', '.foundry', 'bin', 'anvil.exe')
  ];

  for (const candidate of candidatePaths) {
    try {
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    } catch (_) {}
  }

  return process.env.ANVIL_PATH ? process.env.ANVIL_PATH.trim() : 'anvil';
}

async function isAnvilRunningAt(port = 8545) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'web3_clientVersion', params: [], id: 1 }),
      signal: AbortSignal.timeout(1000)
    });
    const data = await res.json();
    return Boolean(data && typeof data.result === 'string' && data.result.toLowerCase().includes('anvil'));
  } catch (_) {
    return false;
  }
}

function getAnvilConfig(networkRecord, blockTime) {
  const balance = Number(networkRecord.nativeCurrency?.faucetInitialFunding ?? DEFAULT_ANVIL_CONFIG.balance);
  if (!Number.isFinite(balance) || balance < 0) {
    throw new Error('nativeCurrency.faucetInitialFunding must be a non-negative number.');
  }

  return {
    chainId: Number(networkRecord.chainId) || DEFAULT_ANVIL_CONFIG.chainId,
    blockTime: Number(blockTime ?? networkRecord.blockTime) || 0,
    balance
  };
}

function buildAnvilArgs(networkRecord, blockTime) {
  const config = getAnvilConfig(networkRecord, blockTime);
  const targetPort = Number(networkRecord.port) || 8545;
  const args = [
    '--port', String(targetPort),
    '--chain-id', String(config.chainId),
    '--host', '127.0.0.1',
    '--balance', String(config.balance)
  ];

  const gas = networkRecord.gasParameters || {};
  if (gas.blockGasLimit !== undefined && gas.blockGasLimit !== null) {
    const limit = String(gas.blockGasLimit);
    if ((typeof gas.blockGasLimit === 'number' && !Number.isSafeInteger(gas.blockGasLimit)) ||
        !/^\d+$/.test(limit) || BigInt(limit) === 0n || BigInt(limit) > 0xffffffffffffffffn) {
      const error = new Error('gasParameters.blockGasLimit must be a positive 64-bit integer.');
      error.statusCode = 400;
      throw error;
    }
    args.push('--gas-limit', limit);
  }
  if (gas.baseFee !== undefined && gas.baseFee !== null) {
    const fee = Number(gas.baseFee);
    const validType = typeof gas.baseFee === 'number' ||
      (typeof gas.baseFee === 'string' && /^\d+$/.test(gas.baseFee));
    if (!validType || !Number.isSafeInteger(fee) || fee < 0) {
      const error = new Error('gasParameters.baseFee must be a non-negative integer in gwei.');
      error.statusCode = 400;
      throw error;
    }
    args.push('--base-fee', (BigInt(fee) * 1000000000n).toString());
  }

  if (networkRecord.statePath) {
    if (fs.existsSync(networkRecord.statePath)) {
      args.push('--load-state', networkRecord.statePath);
    }
    args.push('--dump-state', networkRecord.statePath, '--state-interval', '5');
  }

  if (config.blockTime > 0) {
    args.push('--block-time', String(config.blockTime));
  }

  return args;
}

function getRpcStatePath(statePath) {
  return `${statePath}.rpc-state`;
}

async function callAnvilRpc(rpcUrl, method, params = []) {
  const response = await fetch(rpcUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(10000)
  });
  const payload = await response.json();
  if (!response.ok || payload.error) {
    throw new Error(payload.error?.message || `Anvil RPC ${method} failed with HTTP ${response.status}.`);
  }
  return payload.result;
}

async function loadAnvilSnapshot(networkRecord) {
  if (!networkRecord.statePath) return false;
  const snapshotPath = getRpcStatePath(networkRecord.statePath);

  let snapshot;
  try {
    const snapshotContents = await fs.promises.readFile(snapshotPath, 'utf8');
    snapshot = JSON.parse(snapshotContents);
  } catch (err) {
    if (err.code === 'ENOENT') return false;
    throw new Error(`Could not read the saved Anvil snapshot for "${networkRecord.networkId}": ${err.message}`, { cause: err });
  }

  if (typeof snapshot !== 'string' || !snapshot.startsWith('0x')) {
    throw new Error(`Saved Anvil snapshot for "${networkRecord.networkId}" has an invalid format.`);
  }

  await callAnvilRpc(networkRecord.directRpcUrl, 'anvil_loadState', [snapshot]);
  return true;
}

async function saveAnvilSnapshot(networkRecord) {
  if (!networkRecord.statePath) return;

  const snapshot = await callAnvilRpc(networkRecord.directRpcUrl, 'anvil_dumpState');
  if (typeof snapshot !== 'string' || !snapshot.startsWith('0x')) {
    throw new Error(`Anvil returned an invalid state snapshot for "${networkRecord.networkId}".`);
  }

  const snapshotPath = getRpcStatePath(networkRecord.statePath);
  const temporaryPath = `${snapshotPath}.${process.pid}.tmp`;
  await fs.promises.mkdir(path.dirname(snapshotPath), { recursive: true });
  try {
    await fs.promises.writeFile(temporaryPath, JSON.stringify(snapshot), 'utf8');
    await fs.promises.rename(temporaryPath, snapshotPath);
  } catch (err) {
    await fs.promises.unlink(temporaryPath).catch(() => {});
    throw new Error(`Could not persist the Anvil snapshot for "${networkRecord.networkId}": ${err.message}`, { cause: err });
  }
}

function isPortAvailable(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.listen(port, '127.0.0.1', () => {
      server.close((error) => resolve(!error));
    });
  });
}

async function findAvailablePort(startPort) {
  const firstPort = Number(startPort) || 8545;
  for (let port = firstPort; port <= 65535; port += 1) {
    if (await isPortAvailable(port)) return port;
  }
  throw new Error(`No available RPC port found at or above ${firstPort}.`);
}

function isAnvilStateCompatibilityError(error) {
  const message = String(error?.message || error || '');
  return /failed to parse json file|SerializableTransactionType|invalid value.*--state|data did not match any variant/i.test(message);
}

async function quarantineIncompatibleState(networkRecord) {
  if (!networkRecord.statePath) return null;
  try {
    await fs.promises.access(networkRecord.statePath);
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupPath = `${networkRecord.statePath}.incompatible-${timestamp}`;
  await fs.promises.rename(networkRecord.statePath, backupPath);
  networkRecord.quarantinedStatePath = backupPath;
  return backupPath;
}

/**
 * Spawn an isolated Foundry Anvil process for one logical network.
 * @param {object} networkManager - Instance of NetworkManager.
 * @param {object} networkRecord - Network record.
 * @param {object} options - Options such as blockTime.
 */
async function spawnAnvilProcessAttempt(networkManager, networkRecord, { blockTime } = {}) {
  const requestedPort = Number(networkRecord.port) || 8545;
  const targetPort = await findAvailablePort(requestedPort);
  networkRecord.port = targetPort;
  networkRecord.directRpcUrl = `http://127.0.0.1:${targetPort}`;
  networkRecord.isVirtualSlice = false;
  if (targetPort !== requestedPort) {
    networkManager.appendLog(
      networkRecord.networkId,
      'stdout',
      `Using available RPC port ${targetPort}; requested port ${requestedPort} is already occupied.`
    );
  }

  return new Promise((resolve, reject) => {
    const args = buildAnvilArgs(networkRecord, blockTime);

    const isWindows = process.platform === 'win32';
    const anvilBin = resolveAnvilExecutable();

    let child;
    try {
      child = spawn(anvilBin, args, { shell: isWindows, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (err) {
      return reject(new Error(`Failed to invoke anvil executable (${anvilBin}): ${err.message}. Ensure Foundry anvil is installed or set ANVIL_PATH.`));
    }

    networkRecord.process = child;
    let hasStarted = false;
    let stderrBuffer = '';

    const completeStartup = async () => {
      if (hasStarted) return;
      hasStarted = true;
      try {
        const restored = await loadAnvilSnapshot(networkRecord);
        if (restored) {
          networkManager.appendLog(
            networkRecord.networkId,
            'stdout',
            `Restored the latest Anvil snapshot for "${networkRecord.networkId}".`
          );
        }
        resolve(child);
      } catch (err) {
        reject(err);
      }
    };

    child.stdout.on('data', (data) => {
      const text = data.toString();
      networkManager.appendLog(networkRecord.networkId, 'stdout', text);
      if (!hasStarted && (text.includes('Listening on') || text.includes('0.0.0.0:') || text.includes('127.0.0.1:'))) {
        completeStartup();
      }
    });

    child.stderr.on('data', (data) => {
      const text = data.toString();
      stderrBuffer += text;
      networkManager.appendLog(networkRecord.networkId, 'stderr', text);
      console.error(`[Anvil ${networkRecord.networkId} stderr] ${text.trim()}`);
    });

    child.on('error', (err) => {
      networkRecord.status = 'failed';
      networkRecord.error = err.message;
      if (!hasStarted) {
        reject(new Error(`Anvil process error: ${err.message}`));
      }
    });

    child.on('exit', (code, signal) => {
      const exitMsg = `Anvil process exited with code ${code} and signal ${signal}`;
      networkManager.appendLog(networkRecord.networkId, 'stdout', exitMsg);
      if (networkRecord.status === 'running' || networkRecord.status === 'starting') {
        networkRecord.status = 'stopped';
      }
      if (!hasStarted) {
        let detailedError = exitMsg;
        const trimmed = stderrBuffer.trim();
        if (trimmed) {
          if (trimmed.includes('os error 10048') || trimmed.toLowerCase().includes('address already in use')) {
            detailedError = `Port ${targetPort} is already in use by another non-Anvil service.`;
          } else {
            detailedError = trimmed;
          }
        }
        reject(new Error(`Anvil exited prematurely: ${detailedError}`));
      }
    });

    // Fallback timeout in case stdout banner differed
    setTimeout(() => {
      if (!hasStarted) {
        if (child && !child.killed && child.exitCode === null) {
          completeStartup();
        } else {
          reject(new Error('Anvil startup timed out or process did not start properly.'));
        }
      }
    }, 2500);
  });
}

async function spawnAnvilProcess(networkManager, networkRecord, options = {}) {
  try {
    return await spawnAnvilProcessAttempt(networkManager, networkRecord, options);
  } catch (err) {
    if (!isAnvilStateCompatibilityError(err)) throw err;

    const backupPath = await quarantineIncompatibleState(networkRecord);
    if (!backupPath) throw err;

    const rpcSnapshotExists = await fs.promises.access(getRpcStatePath(networkRecord.statePath))
      .then(() => true)
      .catch(() => false);
    const warning = rpcSnapshotExists
      ? `Anvil state "${networkRecord.statePath}" was incompatible with the installed Foundry version. The original was preserved at "${backupPath}" and recovery is being retried from the RPC snapshot.`
      : `Anvil state "${networkRecord.statePath}" is malformed or incompatible with the installed Foundry version. The original was preserved at "${backupPath}", but no RPC snapshot was available. A fresh managed state is being started; the original requires manual recovery.`;
    networkRecord.error = warning;
    networkManager.appendLog(networkRecord.networkId, 'stderr', warning);
    console.warn(`[NetworkManager] ${warning}`);

    const child = await spawnAnvilProcessAttempt(networkManager, networkRecord, options);
    networkRecord.stateWasRebuilt = !rpcSnapshotExists;
    return child;
  }
}

module.exports = {
  resolveAnvilExecutable,
  spawnAnvilProcess,
  isAnvilRunningAt,
  buildAnvilArgs,
  findAvailablePort,
  getRpcStatePath,
  isAnvilStateCompatibilityError,
  quarantineIncompatibleState,
  loadAnvilSnapshot,
  saveAnvilSnapshot
};
