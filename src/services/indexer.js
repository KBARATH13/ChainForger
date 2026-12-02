const { ethers } = require('ethers');
const AuditLog = require('../models/AuditLog');
const Deployment = require('../models/Deployment');
const NetworkState = require('../models/NetworkState');
const User = require('../models/User');

const AUDIT_VAULT_ABI = [
  'event AuditRecorded(uint256 indexed id, bytes32 indexed stateHash, address indexed operator, string metadata)',
  'function getRecord(uint256 id) external view returns (tuple(uint256 id, bytes32 stateHash, uint256 timestamp, address operator, string metadata))'
];
const STORAGE_ABI = [
  'event ValueStored(address indexed sender, string key, string value, uint256 timestamp)'
];
const storageInterface = new ethers.Interface(STORAGE_ABI);
const auditInterface = new ethers.Interface(AUDIT_VAULT_ABI);
const storageTopic = storageInterface.getEvent('ValueStored').topicHash;
const auditTopic = auditInterface.getEvent('AuditRecorded').topicHash;

async function getCanonicalBlockHash(provider, blockNumber) {
  const block = await provider.send('eth_getBlockByNumber', [
    `0x${Number(blockNumber).toString(16)}`,
    false
  ]);
  return block?.hash || null;
}

class ContractIndexer {
  constructor() {
    this.activeListeners = new Map();
  }

  async resolveWorkspaceOwnerId(networkId) {
    const deployment = await Deployment.findOne({ networkId }).select('workspaceOwnerId creator');
    if (!deployment) throw new Error(`Deployment "${networkId}" not found in MongoDB.`);
    if (deployment.workspaceOwnerId) return deployment.workspaceOwnerId;
    if (!deployment.creator) throw new Error(`Deployment "${networkId}" has no workspace owner or creator.`);

    const creator = await User.findById(deployment.creator).select('tier workspaceOwnerId');
    if (!creator) throw new Error(`Creator for network "${networkId}" not found.`);
    const ownerId = creator.workspaceOwnerId || (creator.tier === 'tier2_owner' ? creator._id : null);
    if (!ownerId) throw new Error(`Workspace owner for network "${networkId}" could not be determined.`);
    await Deployment.updateOne({ networkId }, { $set: { workspaceOwnerId: ownerId } });
    return ownerId;
  }

  async startIndexing(networkId, rpcUrl, auditVaultAddress) {
    this.stopIndexing(networkId);
    const provider = new ethers.JsonRpcProvider(rpcUrl);
    const vaultAddress = auditVaultAddress && ethers.isAddress(auditVaultAddress)
      ? auditVaultAddress.toLowerCase()
      : null;
    const listener = {
      provider,
      vaultAddress,
      vault: vaultAddress ? new ethers.Contract(vaultAddress, AUDIT_VAULT_ABI, provider) : null,
      nextBlock: 0,
      lastProcessedBlock: -1,
      blockHashes: new Map(),
      workspaceOwnerId: null,
      running: false,
      stopped: false,
      poller: null
    };
    this.activeListeners.set(networkId, listener);

    const poll = async () => {
      if (listener.running || listener.stopped) return;
      listener.running = true;
      try {
        if (!listener.workspaceOwnerId) {
          listener.workspaceOwnerId = await this.resolveWorkspaceOwnerId(networkId);
        }
        const latestBlock = await provider.getBlockNumber();
        let rewindTo = 0;
        let foundCommon = false;
        if (listener.blockHashes.size > 0) {
          const highestKnown = Math.min(listener.lastProcessedBlock, latestBlock);
          for (let number = highestKnown; number >= 0; number -= 1) {
            const knownHash = listener.blockHashes.get(number);
            if (!knownHash) break;
            const canonicalHash = await getCanonicalBlockHash(provider, number);
            if (canonicalHash === knownHash) {
              rewindTo = number + 1;
              foundCommon = true;
              break;
            }
          }
          if (!foundCommon) rewindTo = 0;
          if (rewindTo < listener.nextBlock) {
            listener.nextBlock = rewindTo;
            for (const knownNumber of listener.blockHashes.keys()) {
              if (knownNumber >= rewindTo) listener.blockHashes.delete(knownNumber);
            }
            console.warn(`[Indexer:${networkId}] Reorganization detected; replaying from block ${rewindTo}.`);
          }
        }
        while (!listener.stopped && listener.nextBlock <= latestBlock) {
          const toBlock = Math.min(listener.nextBlock + 1999, latestBlock);
          const topics = vaultAddress ? [storageTopic, auditTopic] : [storageTopic];
          const rawLogs = await provider.send('eth_getLogs', [{
            fromBlock: `0x${listener.nextBlock.toString(16)}`,
            toBlock: `0x${toBlock.toString(16)}`,
            topics: [topics]
          }]);
          const logs = rawLogs.map((log) => ({
            ...log,
            blockNumber: Number.parseInt(log.blockNumber, 16),
            index: Number.parseInt(log.logIndex, 16),
            transactionIndex: Number.parseInt(log.transactionIndex, 16)
          }));
          const canonicalStorage = [];
          const canonicalAudit = [];
          for (const log of logs) {
            if (listener.stopped) break;
            if (log.topics[0] === storageTopic) {
              let parsed;
              try {
                parsed = storageInterface.parseLog(log);
              } catch (err) {
                console.warn(`[Indexer:${networkId}] Skipping malformed ValueStored log:`, err.message);
                continue;
              }
              const { sender, key, value, timestamp } = parsed.args;
              const eventTimestamp = new Date(Number(timestamp) * 1000);
              if (!Number.isFinite(eventTimestamp.getTime())) {
                console.warn(`[Indexer:${networkId}] Skipping ValueStored log with invalid timestamp.`);
                continue;
              }
              await NetworkState.updateOne(
                { networkId, transactionHash: log.transactionHash, logIndex: log.index },
                { $set: {
                  networkId, workspaceOwnerId: listener.workspaceOwnerId,
                  contractAddress: log.address.toLowerCase(), sender: sender.toLowerCase(),
                  key, value, eventTimestamp,
                  blockNumber: log.blockNumber, blockHash: log.blockHash,
                  transactionHash: log.transactionHash, logIndex: log.index
                } },
                { upsert: true }
              );
              canonicalStorage.push({ transactionHash: log.transactionHash, logIndex: log.index });
            } else if (vaultAddress && log.address.toLowerCase() === vaultAddress) {
              const { id, stateHash, operator, metadata } = auditInterface.parseLog(log).args;
              const record = await listener.vault.getRecord(id);
              await AuditLog.updateOne(
                { networkId, contractAddress: vaultAddress, recordId: Number(id) },
                { $set: {
                  networkId, workspaceOwnerId: listener.workspaceOwnerId, contractAddress: vaultAddress,
                  recordId: Number(id), stateHash, metadata, operator: operator.toLowerCase(),
                  blockNumber: log.blockNumber, blockHash: log.blockHash,
                  transactionHash: log.transactionHash,
                  eventTimestamp: new Date(Number(record.timestamp) * 1000), syncedFromChain: true
                } },
                { upsert: true }
              );
              canonicalAudit.push({ recordId: Number(id), transactionHash: log.transactionHash });
            }
          }
          const range = { $gte: listener.nextBlock, $lte: toBlock };
          await NetworkState.deleteMany({
            networkId,
            blockNumber: range,
            ...(canonicalStorage.length ? { $nor: canonicalStorage } : {})
          });
          if (vaultAddress) {
            await AuditLog.deleteMany({
              networkId,
              contractAddress: vaultAddress,
              blockNumber: range,
              ...(canonicalAudit.length ? { $nor: canonicalAudit } : {})
            });
          }
          if (!listener.stopped) {
            const blockHash = await getCanonicalBlockHash(provider, toBlock);
            if (blockHash) {
              listener.blockHashes.set(toBlock, blockHash);
              listener.lastProcessedBlock = toBlock;
            }
            listener.nextBlock = toBlock + 1;
          }
        }
      } catch (err) {
        if (!listener.stopped) console.error(`[Indexer:${networkId}] Sync failed:`, err.message);
      } finally {
        listener.running = false;
      }
    };
    listener.syncNow = poll;
    listener.poller = setInterval(poll, 3000);
    poll();
    console.log(`[Indexer] Started event indexing for network "${networkId}".`);
  }

  stopIndexing(networkId) {
    const listener = this.activeListeners.get(networkId);
    if (!listener) return;
    listener.stopped = true;
    clearInterval(listener.poller);
    listener.provider.destroy();
    this.activeListeners.delete(networkId);
    console.log(`[Indexer] Stopped event indexing for network "${networkId}".`);
  }

  async getAuditLogs(networkId, limit = 50) {
    const query = Array.isArray(networkId)
      ? { networkId: { $in: networkId } }
      : networkId ? { networkId } : {};
    return AuditLog.find(query).sort({ createdAt: -1 }).limit(limit);
  }
}

module.exports = new ContractIndexer();
