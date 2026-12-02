const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeNetworkOptions } = require('../src/services/networkCapabilities');

test('Public options normalize to the implemented Anvil capabilities', () => {
  const normalized = normalizeNetworkOptions({
    templateCategory: 'public',
    type: 'anvil',
    consensus: 'instant',
    port: '8545',
    chainId: '31337',
    blockTime: '0',
    nativeCurrency: { name: 'Demo Ether', symbol: 'DEMO', faucetInitialFunding: '5000' },
    tokenSettings: {
      enabled: true,
      name: 'Demo Token',
      symbol: 'DMT',
      decimals: '6',
      initialSupply: '2500'
    },
    nftSettings: {
      enabled: true,
      name: 'Demo Assets',
      symbol: 'DMA',
      policy: 'STRICT_UNIQUE',
      maxSupply: '100'
    },
    gasParameters: { blockGasLimit: '25000000', baseFee: '3', zeroGasMode: false }
  });

  assert.equal(normalized.consensus, 'instant');
  assert.equal(normalized.tokenSettings.decimals, 6);
  assert.equal(normalized.nftSettings.maxSupply, 100);
  assert.equal(normalized.nativeCurrency.faucetInitialFunding, 5000);
  assert.equal(normalized.gasParameters.baseFee, 3);
});

test('API defaults match the deployment form for each network category', () => {
  const expected = {
    public: {
      type: 'anvil', consensus: 'instant', port: 8545, chainId: 31338, blockTime: 2,
      participantCount: 1, validatorSignerCount: 1,
      gasParameters: {
        blockGasLimit: '30000000', baseFee: 1, zeroGasMode: false, scope: 'configured'
      },
      tokenSettings: {
        enabled: true, name: 'ChainForger Governance', symbol: 'CFG',
        decimals: 18, initialSupply: 1_000_000
      },
      nftSettings: {
        enabled: true, name: 'Enterprise Proof-of-Asset', symbol: 'EPOA',
        policy: 'STRICT_UNIQUE', maxSupply: 1000
      }
    },
    private: {
      type: 'docker', consensus: 'clique', port: 8550, chainId: 1337, blockTime: 1,
      participantCount: 1, validatorSignerCount: 1,
      gasParameters: {
        blockGasLimit: '30000000', baseFee: 0, zeroGasMode: true,
        minimumGasPriceWei: '1',
        scope: 'zero-base-fee-with-1-wei-minimum-gas-price'
      },
      tokenSettings: { enabled: false },
      nftSettings: { enabled: false }
    },
    consortium: {
      type: 'docker', consensus: 'clique', port: 8552, chainId: 2026, blockTime: 3,
      participantCount: 1, validatorSignerCount: 1,
      gasParameters: {
        blockGasLimit: '30000000', baseFee: 0, zeroGasMode: true,
        minimumGasPriceWei: '1',
        scope: 'zero-base-fee-with-1-wei-minimum-gas-price'
      },
      tokenSettings: { enabled: false },
      nftSettings: { enabled: false }
    }
  };
  for (const [category, values] of Object.entries(expected)) {
    const normalized = normalizeNetworkOptions({ templateCategory: category });
    const actual = Object.fromEntries(
      Object.keys(values).map((key) => [key, normalized[key]])
    );
    assert.deepEqual(actual, values);
    assert.deepEqual(normalized.nativeCurrency, {
      name: 'ChainForger Ether', symbol: 'CFE', faucetInitialFunding: 10000,
      scope: category === 'public' ? 'pre-funded-anvil-accounts' : 'validator-accounts'
    });
  }
});

test('existing Public Anvil records may recover their legacy Clique metadata as instant', () => {
  const normalized = normalizeNetworkOptions({
    reuseExisting: true,
    templateCategory: 'public',
    type: 'anvil',
    consensus: 'clique',
    chainId: 1337
  });
  assert.equal(normalized.consensus, 'instant');
  assert.throws(() => normalizeNetworkOptions({
    templateCategory: 'public',
    type: 'anvil',
    consensus: 'clique',
    chainId: 1337
  }), /Anvil instant/);
});

test('Private and Consortium reject unsupported and falsely claimed settings', () => {
  for (const override of [
    { consensus: 'ibft' },
    { tokenSettings: { enabled: true } },
    { nftSettings: { enabled: true } },
    { privateStateEncryption: true },
    { strictWhitelist: true },
    { hybridMode: 'bridge' },
    { interopRules: { crossModulePermissions: true } },
    { interopRules: { quorumPercentage: 66 } }
  ]) {
    assert.throws(() => normalizeNetworkOptions({
      templateCategory: 'private',
      type: 'docker',
      consensus: 'clique',
      participantCount: 2,
      gasParameters: { blockGasLimit: '30000000', baseFee: 1 },
      ...override
    }), /support|available|represented/);
  }
});

test('managed recovery preserves generated validators while new deployments reject them', () => {
  const validatorNodes = [{ nodeId: 'validator-1', role: 'validator' }];
  for (const templateCategory of ['private', 'consortium']) {
    const options = {
      templateCategory,
      type: 'docker',
      consensus: 'clique',
      participantCount: 1,
      validatorNodes
    };
    assert.throws(() => normalizeNetworkOptions(options), /validatorNodes are generated/);
    assert.deepEqual(normalizeNetworkOptions({ ...options, reuseExisting: true }).validatorNodes, validatorNodes);
  }
});

test('Clique zero-gas mode applies zero base fee and validates topology cardinality', () => {
  const normalized = normalizeNetworkOptions({
    templateCategory: 'consortium',
    type: 'docker',
    consensus: 'clique',
    participantCount: 4,
    validatorSignerCount: 4,
    nativeCurrency: { faucetInitialFunding: 1234 },
    gasParameters: {
      blockGasLimit: '30000000',
      baseFee: 9,
      zeroGasMode: true
    }
  });

  assert.equal(normalized.gasParameters.baseFee, 0);
  assert.equal(normalized.gasParameters.zeroGasMode, true);
  assert.throws(() => normalizeNetworkOptions({
    templateCategory: 'consortium',
    type: 'docker',
    consensus: 'clique',
    participantCount: 2,
    validatorSignerCount: 4
  }), /must match/);
});

test('invalid numeric, token, and NFT settings are rejected', () => {
  const base = {
    templateCategory: 'public',
    type: 'anvil',
    consensus: 'instant',
    chainId: 31337
  };
  for (const options of [
    { port: 0 },
    { chainId: 1.5 },
    { blockTime: -1 },
    { nativeCurrency: { faucetInitialFunding: -1 } },
    { tokenSettings: { enabled: true, name: 'x', symbol: '!', decimals: 256, initialSupply: 1 } },
    { nftSettings: { enabled: true, name: 'x', symbol: '!', policy: 'UNKNOWN', maxSupply: 1 } },
    { gasParameters: { blockGasLimit: '0' } },
    { gasParameters: { baseFee: -1 } }
  ]) {
    assert.throws(() => normalizeNetworkOptions({ ...base, ...options }));
  }
  assert.throws(() => normalizeNetworkOptions({
    ...base,
    tokenSettings: { enabled: true, decimals: 255, initialSupply: 1 }
  }), /within uint256/);
  assert.equal(normalizeNetworkOptions({
    ...base,
    tokenSettings: { enabled: true, decimals: 255, initialSupply: 0 }
  }).tokenSettings.decimals, 255);
});

test('settings enforce the same Public block-time and Consortium signer limits as the UI', () => {
  assert.equal(normalizeNetworkOptions({
    templateCategory: 'public', blockTime: 30
  }).blockTime, 30);
  assert.throws(() => normalizeNetworkOptions({
    templateCategory: 'public', blockTime: 31
  }), /between 0 and 30/);
  assert.equal(normalizeNetworkOptions({
    templateCategory: 'consortium', participantCount: 16, validatorSignerCount: 16
  }).validatorSignerCount, 16);
  assert.throws(() => normalizeNetworkOptions({
    templateCategory: 'consortium', participantCount: 17, validatorSignerCount: 17
  }), /between 1 and 16/);
});
