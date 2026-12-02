const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const {
  buildAnvilArgs,
  findAvailablePort,
  getRpcStatePath,
  isAnvilStateCompatibilityError,
  quarantineIncompatibleState,
  loadAnvilSnapshot,
  saveAnvilSnapshot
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
  assert.equal(args[args.indexOf('--host') + 1], '127.0.0.1');
});

test('Anvil applies the configured block gas limit and initial base fee in gwei', () => {
  const args = buildAnvilArgs({
    port: 8546,
    gasParameters: { blockGasLimit: '25000000', baseFee: 3 }
  });
  assert.equal(args[args.indexOf('--gas-limit') + 1], '25000000');
  assert.equal(args[args.indexOf('--base-fee') + 1], '3000000000');

  const zeroFeeArgs = buildAnvilArgs({ gasParameters: { baseFee: 0 } });
  assert.equal(zeroFeeArgs[zeroFeeArgs.indexOf('--base-fee') + 1], '0');
});

test('invalid configured gas settings are rejected before Anvil is started', () => {
  for (const blockGasLimit of ['0', '-1', '1e6', '18446744073709551616', Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => buildAnvilArgs({ gasParameters: { blockGasLimit } }), /blockGasLimit/);
  }
  for (const baseFee of [-1, 0.1, Number.MAX_SAFE_INTEGER + 1, '', false]) {
    assert.throws(() => buildAnvilArgs({ gasParameters: { baseFee } }), /baseFee/);
  }
});

test('each Anvil process loads and periodically persists its own network state file', () => {
  const firstArgs = buildAnvilArgs({
    networkId: 'network-one',
    statePath: 'states/network-one.json',
    port: 8545,
    chainId: 31337
  });
  const secondArgs = buildAnvilArgs({
    networkId: 'network-two',
    statePath: 'states/network-two.json',
    port: 8546,
    chainId: 31337
  });

  assert.ok(firstArgs.includes('states/network-one.json'));
  assert.ok(secondArgs.includes('states/network-two.json'));
  assert.ok(firstArgs.includes('--state-interval'));
  assert.ok(firstArgs.includes('--dump-state'));
  assert.equal(firstArgs.includes('--load-state'), fs.existsSync(firstArgs[firstArgs.indexOf('--dump-state') + 1]));
  assert.equal(firstArgs[firstArgs.indexOf('--state-interval') + 1], '5');
});

test('port allocation skips a port that is already bound', async (t) => {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const occupiedPort = server.address().port;
  const availablePort = await findAvailablePort(occupiedPort);

  assert.notEqual(availablePort, occupiedPort);
});

test('Anvil snapshots are saved and restored through its RPC interface', async (t) => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chainforger-anvil-state-'));
  const network = {
    networkId: 'snapshot-test',
    statePath: path.join(stateDir, 'snapshot-test.json'),
    directRpcUrl: 'http://127.0.0.1:8545'
  };
  const originalFetch = globalThis.fetch;
  const rpcCalls = [];

  globalThis.fetch = async (_url, options) => {
    const request = JSON.parse(options.body);
    rpcCalls.push(request);
    return {
      ok: true,
      status: 200,
      json: async () => ({ result: request.method === 'anvil_dumpState' ? '0x1234' : true })
    };
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
    fs.rmSync(stateDir, { recursive: true, force: true });
  });

  await saveAnvilSnapshot(network);
  assert.equal(JSON.parse(fs.readFileSync(getRpcStatePath(network.statePath), 'utf8')), '0x1234');
  assert.equal(await loadAnvilSnapshot(network), true);
  assert.deepEqual(rpcCalls.map(({ method, params }) => [method, params]), [
    ['anvil_dumpState', []],
    ['anvil_loadState', ['0x1234']]
  ]);
});

test('incompatible state errors are recognized and quarantined without deletion', async (t) => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chainforger-invalid-state-'));
  const statePath = path.join(stateDir, 'legacy.json');
  fs.writeFileSync(statePath, '{"broken":', 'utf8');
  t.after(() => fs.rmSync(stateDir, { recursive: true, force: true }));

  assert.equal(
    isAnvilStateCompatibilityError(
      new Error('failed to parse json file: data did not match any variant of SerializableTransactionType')
    ),
    true
  );
  assert.equal(isAnvilStateCompatibilityError(new Error('address already in use')), false);

  const network = { statePath };
  const backupPath = await quarantineIncompatibleState(network);
  assert.ok(backupPath);
  assert.equal(fs.existsSync(statePath), false);
  assert.equal(fs.readFileSync(backupPath, 'utf8'), '{"broken":');
  assert.equal(network.quarantinedStatePath, backupPath);
});
