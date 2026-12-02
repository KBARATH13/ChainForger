const test = require('node:test');
const assert = require('node:assert/strict');
const GenesisGenerator = require('../src/services/genesisGenerator');

const first = '0x1111111111111111111111111111111111111111';
const second = '0x2222222222222222222222222222222222222222';

test('Clique genesis orders unique validators and preserves the exact chain settings', () => {
  const genesis = GenesisGenerator.generateGenesis({
    consensus: 'clique',
    chainId: 45678,
    blockTime: 3,
    gasLimit: '9007199254740993',
    baseFee: 3_000_000_000,
    signerBalance: 5000n * 10n ** 18n,
    signers: [second, first]
  });
  assert.equal(genesis.config.chainId, 45678);
  assert.equal(genesis.config.clique.period, 3);
  assert.equal(genesis.gasLimit, '0x20000000000001');
  assert.equal(genesis.baseFeePerGas, '0xb2d05e00');
  assert.equal(genesis.extradata,
    `0x${'00'.repeat(32)}${first.slice(2)}${second.slice(2)}${'00'.repeat(65)}`);
  assert.equal(
    genesis.alloc[first.slice(2)].balance,
    `0x${(5000n * 10n ** 18n).toString(16)}`
  );
  assert.ok(genesis.alloc[second.slice(2)]);
});

test('Clique genesis rejects malformed or duplicated validators and invalid settings', () => {
  for (const signers of [[], ['0x1234'], [`0x${'0'.repeat(40)}`], [first, first.toUpperCase()]]) {
    assert.throws(() => GenesisGenerator.generateGenesis({ consensus: 'clique', signers }), /signer/i);
  }
  for (const options of [
    { chainId: 0 },
    { chainId: 1.5 },
    { blockTime: 0 },
    { gasLimit: '0' },
    { gasLimit: 'invalid' },
    { gasLimit: '18446744073709551616' }
  ]) {
    assert.throws(() => GenesisGenerator.generateGenesis({ consensus: 'clique', ...options }));
  }
});

test('IBFT genesis encodes the validator set in Besu extraData', () => {
  const genesis = GenesisGenerator.generateGenesis({
    consensus: 'ibft',
    chainId: 2026,
    blockTime: 2,
    gasLimit: '30000000',
    signers: [first, second]
  });

  assert.equal(genesis.config.chainId, 2026);
  assert.equal(genesis.config.ibft2.blockperiodseconds, 2);
  assert.match(genesis.extradata, /^0xf[0-9a-f]+$/);
  assert.ok(genesis.extradata.length > 70);
  assert.ok(genesis.alloc[first.slice(2)]);
  assert.ok(genesis.alloc[second.slice(2)]);
});
