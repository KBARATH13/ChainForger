const test = require('node:test');
const assert = require('node:assert/strict');
const Deployment = require('../src/models/Deployment');
const RetainedNetworkVolume = require('../src/models/RetainedNetworkVolume');
const RetainedAnvilState = require('../src/models/RetainedAnvilState');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  oneCalendarMonthAfter,
  cleanupExpiredVolumes,
  retainAnvilState,
  cleanupExpiredAnvilStates,
  reconcileRetainedAnvilStates
} = require('../src/services/networkVolumes');

test('one-month retention clamps dates at the end of the following month', () => {
  assert.equal(oneCalendarMonthAfter(new Date('2024-01-31T12:34:56Z')).toISOString(), '2024-02-29T12:34:56.000Z');
  assert.equal(oneCalendarMonthAfter(new Date('2026-12-15T12:34:56Z')).toISOString(), '2027-01-15T12:34:56.000Z');
});

test('cleanup removes only expired, unreferenced volumes with matching ownership labels', async (t) => {
  const originalFind = RetainedNetworkVolume.find;
  const originalDelete = RetainedNetworkVolume.deleteOne;
  const originalExists = Deployment.exists;
  const previousReadyState = Deployment.db.readyState;
  Deployment.db.readyState = 1;
  const name = (number) => `chainforger-network-00000000-0000-4000-8000-${String(number).padStart(12, '0')}`;
  const records = [
    { _id: 1, volumeName: name(1), networkId: 'expired', expiresAt: new Date('2026-01-01') },
    { _id: 2, volumeName: name(2), networkId: 'active', expiresAt: new Date('2026-01-01') },
    { _id: 3, volumeName: name(3), networkId: 'future', expiresAt: new Date('2027-01-01') },
    { _id: 4, volumeName: name(4), networkId: 'mismatch', expiresAt: new Date('2026-01-01') }
  ];
  const removed = [];
  const deleted = [];
  RetainedNetworkVolume.find = async ({ expiresAt }) => records.filter((record) => record.expiresAt <= expiresAt.$lte);
  RetainedNetworkVolume.deleteOne = async (filter) => { deleted.push(filter._id); };
  Deployment.exists = async ({ dataVolume }) => dataVolume === name(2);
  const docker = {
    getVolume: (volumeName) => ({
      inspect: async () => ({
        Labels: {
          'com.chainforger.managed': 'network-state',
          'com.chainforger.network-id': volumeName === name(4) ? 'someone-else' : 'expired'
        }
      }),
      remove: async () => { removed.push(volumeName); }
    })
  };
  t.after(() => {
    RetainedNetworkVolume.find = originalFind;
    RetainedNetworkVolume.deleteOne = originalDelete;
    Deployment.exists = originalExists;
    Deployment.db.readyState = previousReadyState;
  });

  await cleanupExpiredVolumes(docker, new Date('2026-06-01'));
  assert.deepEqual(removed, [name(1)]);
  assert.deepEqual(deleted, [1]);
});

test('Anvil state is retained for one calendar month before managed cleanup', async (t) => {
  const statesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chainforger-state-retention-'));
  const network = {
    networkId: 'retained-public',
    companyName: 'Retention Test',
    statePath: path.join(statesDir, 'retained-public.json')
  };
  fs.writeFileSync(network.statePath, '{"state":"current"}');
  fs.writeFileSync(`${network.statePath}.rpc-state`, '"0x1234"');
  fs.writeFileSync(`${network.statePath}.incompatible-old`, '{"state":"old"}');

  const originalCreate = RetainedAnvilState.create;
  const originalFind = RetainedAnvilState.find;
  const originalDelete = RetainedAnvilState.deleteOne;
  const originalExists = Deployment.exists;
  const previousReadyState = Deployment.db.readyState;
  Deployment.db.readyState = 1;
  let retainedRecord;
  RetainedAnvilState.create = async (record) => { retainedRecord = { _id: 1, ...record }; return retainedRecord; };
  RetainedAnvilState.find = async () => [{
    ...retainedRecord,
    expiresAt: new Date('2026-01-01')
  }];
  RetainedAnvilState.deleteOne = async () => {};
  Deployment.exists = async () => false;
  t.after(() => {
    RetainedAnvilState.create = originalCreate;
    RetainedAnvilState.find = originalFind;
    RetainedAnvilState.deleteOne = originalDelete;
    Deployment.exists = originalExists;
    Deployment.db.readyState = previousReadyState;
    fs.rmSync(statesDir, { recursive: true, force: true });
  });

  const retainedUntil = await retainAnvilState(network, statesDir);
  assert.ok(retainedUntil > new Date());
  assert.equal(fs.existsSync(network.statePath), false);
  assert.equal(fs.readdirSync(retainedRecord.retentionDirectory).length, 3);

  await cleanupExpiredAnvilStates(statesDir, new Date('2026-02-01'));
  assert.equal(fs.existsSync(retainedRecord.retentionDirectory), false);
});

test('reconciliation removes retained metadata when every recorded state file is missing', async (t) => {
  const statesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chainforger-retention-reconcile-'));
  const missingDirectory = path.join(statesDir, 'retained', 'asus-2026-12-01');
  const originalFind = RetainedAnvilState.find;
  const originalDelete = RetainedAnvilState.deleteOne;
  const previousReadyState = Deployment.db.readyState;
  Deployment.db.readyState = 1;
  const records = [
    {
      _id: 'orphaned',
      networkId: 'asus',
      retentionDirectory: missingDirectory,
      files: [path.join(missingDirectory, 'asus.json')]
    }
  ];
  const deleted = [];
  RetainedAnvilState.find = async () => records;
  RetainedAnvilState.deleteOne = async (filter) => {
    deleted.push(filter._id);
    return { acknowledged: true, deletedCount: 1 };
  };
  t.after(() => {
    RetainedAnvilState.find = originalFind;
    RetainedAnvilState.deleteOne = originalDelete;
    Deployment.db.readyState = previousReadyState;
    fs.rmSync(statesDir, { recursive: true, force: true });
  });

  assert.equal(await reconcileRetainedAnvilStates(statesDir), 1);
  assert.deepEqual(deleted, ['orphaned']);
});
