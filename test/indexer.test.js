const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { ethers } = require('ethers');
const Deployment = require('../src/models/Deployment');
const NetworkState = require('../src/models/NetworkState');
const indexer = require('../src/services/indexer');

test('storage event indexing catches up, deduplicates replay, and removes reorged records', async (t) => {
  const iface = new ethers.Interface([
    'event ValueStored(address indexed sender, string key, string value, uint256 timestamp)'
  ]);
  const createLog = (fill, value = 'value') => {
    const eventLog = iface.encodeEventLog(iface.getEvent('ValueStored'), [
      '0x0000000000000000000000000000000000000001', 'key', value, 123
    ]);
    return {
      address: '0x0000000000000000000000000000000000000002',
      blockHash: `0x${fill.repeat(64)}`, blockNumber: '0x1',
      data: eventLog.data, logIndex: '0x0', removed: false, topics: eventLog.topics,
      transactionHash: `0x${String.fromCharCode(fill.charCodeAt(0) + 1).repeat(64)}`,
      transactionIndex: '0x0'
    };
  };
  let currentLog = createLog('a');
  const app = express();
  app.use(express.json());
  app.post('/', (req, res) => {
    const processRequest = (item) => ({
      jsonrpc: '2.0', id: item.id,
      result: item.method === 'eth_chainId' ? '0x7a69'
        : item.method === 'eth_blockNumber' ? '0x1'
        : item.method === 'eth_getBlockByNumber' ? {
            hash: currentLog.blockHash,
            parentHash: `0x${'0'.repeat(64)}`,
            number: '0x1',
            timestamp: '0x1',
            nonce: `0x${'0'.repeat(16)}`,
            difficulty: '0x1',
            gasLimit: '0x1c9c380',
            gasUsed: '0x0',
            miner: '0x0000000000000000000000000000000000000000',
            extraData: '0x',
            baseFeePerGas: '0x0',
            transactions: []
          }
        : [currentLog]
    });
    res.json(Array.isArray(req.body) ? req.body.map(processRequest) : processRequest(req.body));
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const originalFind = Deployment.findOne;
  const originalUpdate = NetworkState.updateOne;
  const originalDelete = NetworkState.deleteMany;
  const records = new Map();
  Deployment.findOne = () => ({ select: async () => ({ workspaceOwnerId: 'owner-id' }) });
  NetworkState.updateOne = async (filter, update) => {
    records.set(`${filter.networkId}:${filter.transactionHash}:${filter.logIndex}`, update.$set);
  };
  NetworkState.deleteMany = async (filter) => {
    const canonical = new Set((filter.$nor || []).map((item) =>
      `${item.transactionHash}:${item.logIndex}`
    ));
    for (const recordKey of records.keys()) {
      const [, transactionHash, logIndex] = recordKey.split(':');
      if (!canonical.has(`${transactionHash}:${logIndex}`)) records.delete(recordKey);
    }
  };
  t.after(async () => {
    indexer.stopIndexing('indexer-test');
    Deployment.findOne = originalFind;
    NetworkState.updateOne = originalUpdate;
    NetworkState.deleteMany = originalDelete;
    await new Promise((resolve) => server.close(resolve));
  });

  const url = `http://127.0.0.1:${server.address().port}`;
  const waitForSync = async () => {
    for (let attempt = 0; attempt < 50; attempt += 1) {
      if (records.size === 1 && !indexer.activeListeners.get('indexer-test').running) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('Indexer did not synchronize the event.');
  };
  await indexer.startIndexing('indexer-test', url);
  await waitForSync();
  assert.equal([...records.values()][0].workspaceOwnerId, 'owner-id');
  assert.equal([...records.values()][0].value, 'value');

  indexer.stopIndexing('indexer-test');
  await indexer.startIndexing('indexer-test', url);
  await waitForSync();
  assert.equal(records.size, 1);

  currentLog = createLog('c', 'canonical-value');
  await indexer.activeListeners.get('indexer-test').syncNow();
  assert.ok(indexer.activeListeners.get('indexer-test').blockHashes.has(1));
  assert.equal(records.size, 1);
  assert.equal(
    [...records.values()][0].value,
    'canonical-value',
    JSON.stringify([...records.entries()])
  );
  assert.equal([...records.values()][0].blockHash, currentLog.blockHash);
});
