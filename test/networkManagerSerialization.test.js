const test = require('node:test');
const assert = require('node:assert/strict');
const networkManager = require('../src/services/networkManager');
const Deployment = require('../src/models/Deployment');

test('serialized network responses include the configured block time', () => {
  const serialized = networkManager.serializeNetwork({
    networkId: 'private-test',
    type: 'docker',
    port: 18550,
    blockTime: 7,
    logs: []
  });

  assert.equal(serialized.blockTime, 7);
});

test('managed response gas metadata remains truthful for legacy stored records', () => {
  const serialized = networkManager.serializeNetwork({
    networkId: 'private-test',
    templateCategory: 'private',
    type: 'docker',
    gasParameters: { zeroGasMode: true, baseFee: 0 }
  });

  assert.equal(serialized.gasParameters.minimumGasPriceWei, '1');
  assert.equal(
    serialized.gasParameters.scope,
    'zero-base-fee-with-1-wei-minimum-gas-price'
  );
});

test('deployment schema retains the managed minimum gas price metadata', () => {
  const record = new Deployment({
    networkId: 'private-test',
    port: 18550,
    chainId: 1337,
    rpcUrl: 'http://127.0.0.1:18550',
    gasParameters: { minimumGasPriceWei: '1' }
  });

  assert.equal(record.gasParameters.minimumGasPriceWei, '1');
});
