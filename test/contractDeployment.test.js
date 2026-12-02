const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createDeploymentEnvironment,
  parseContractAddresses
} = require('../src/services/contractDeployment');

test('deployment environment reflects the configured token and NFT settings', () => {
  const environment = createDeploymentEnvironment({
    tokenSettings: {
      enabled: true,
      name: 'Example Token',
      symbol: 'EXT',
      decimals: 6,
      initialSupply: 2500
    },
    nftSettings: {
      enabled: true,
      name: 'Example Assets',
      symbol: 'EXA',
      policy: 'MULTI_MINT_SERIES',
      maxSupply: 50
    }
  });

  assert.equal(environment.TOKEN_NAME, 'Example Token');
  assert.equal(environment.TOKEN_INITIAL_SUPPLY, '2500');
  assert.equal(environment.TOKEN_DECIMALS, '6');
  assert.equal(environment.NFT_ENABLED, 'true');
  assert.equal(environment.NFT_POLICY, 'MULTI_MINT_SERIES');
  assert.equal(environment.NFT_MAX_SUPPLY, '50');
});

test('deployment environment preserves optional contract settings', () => {
  const environment = createDeploymentEnvironment({
    tokenSettings: { enabled: false },
    nftSettings: { enabled: false }
  });

  assert.equal(environment.TOKEN_ENABLED, 'false');
  assert.equal(environment.NFT_ENABLED, 'false');
});

test('contract address parser uses the last deployment log for each contract', () => {
  const addresses = parseContractAddresses([
    'BaseRBAC deployed at: 0x0000000000000000000000000000000000000001',
    'AuditVault deployed at: 0x0000000000000000000000000000000000000002',
    'BaseRBAC deployed at: 0x0000000000000000000000000000000000000003',
    'CustomToken deployed at: 0x0000000000000000000000000000000000000004',
    'ChainForgerNFT deployed at: 0x0000000000000000000000000000000000000005'
  ].join('\n'));

  assert.deepEqual(addresses, {
    baseRBAC: '0x0000000000000000000000000000000000000003',
    auditVault: '0x0000000000000000000000000000000000000002',
    customToken: '0x0000000000000000000000000000000000000004',
    chainForgerNFT: '0x0000000000000000000000000000000000000005'
  });
});
