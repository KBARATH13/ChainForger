const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const {
  buildAnvilArgs,
  canShareAnvil,
  findAvailablePort
} = require('../src/services/publicNetwork');

test('Anvil starts accounts with the configured initial faucet funding', () => {
  const args = buildAnvilArgs({
    port: 8546,
    chainId: 31338,
    nativeCurrency: { faucetInitialFunding: 5000 }
  }, 3);

  assert.equal(args[args.indexOf('--balance') + 1], '5000');
  assert.equal(args[args.indexOf('--chain-id') + 1], '31338');
  assert.equal(args[args.indexOf('--block-time') + 1], '3');
});

test('Anvil engines are shared only when chain settings and funding match', () => {
  const masterConfig = { chainId: 31337, blockTime: 2, balance: 10000 };

  assert.equal(canShareAnvil(masterConfig, { ...masterConfig }), true);
  assert.equal(canShareAnvil(masterConfig, { ...masterConfig, balance: 5000 }), false);
});

test('port allocation skips a port that is already bound', async (t) => {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const occupiedPort = server.address().port;
  const availablePort = await findAvailablePort(occupiedPort);

  assert.notEqual(availablePort, occupiedPort);
});
