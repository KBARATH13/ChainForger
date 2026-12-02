const Deployment = require('../models/Deployment');
const RetainedNetworkVolume = require('../models/RetainedNetworkVolume');
const RetainedAnvilState = require('../models/RetainedAnvilState');
const fs = require('fs');
const path = require('path');

const VOLUME_PATTERN = /^chainforger-network-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;

async function ensureNetworkVolume(docker, network) {
  const name = network.dataVolume;
  if (!VOLUME_PATTERN.test(name || '')) {
    throw new Error('A valid dedicated network volume is required.');
  }
  const labels = {
    'com.chainforger.managed': 'network-state',
    'com.chainforger.network-id': network.networkId
  };
  let volume;
  let created = false;
  try {
    volume = await docker.getVolume(name).inspect();
  } catch (err) {
    if (err.statusCode !== 404) throw err;
    const createdVolume = await docker.createVolume({ Name: name, Labels: labels });
    volume = await createdVolume.inspect();
    created = true;
  }
  if (volume.Labels?.['com.chainforger.managed'] !== labels['com.chainforger.managed'] ||
      volume.Labels?.['com.chainforger.network-id'] !== labels['com.chainforger.network-id']) {
    throw new Error(`Docker volume "${name}" is not owned by network "${network.networkId}".`);
  }
  return created;
}

function oneCalendarMonthAfter(date) {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + 1;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(
    year, month, Math.min(date.getUTCDate(), lastDay),
    date.getUTCHours(), date.getUTCMinutes(), date.getUTCSeconds(), date.getUTCMilliseconds()
  ));
}

async function retainNetworkVolume(network) {
  if (!VOLUME_PATTERN.test(network.dataVolume || '')) {
    throw new Error('Cannot retain an invalid network volume.');
  }
  const deletedAt = new Date();
  const expiresAt = oneCalendarMonthAfter(deletedAt);
  await RetainedNetworkVolume.updateOne(
    { volumeName: network.dataVolume },
    { $set: {
      volumeName: network.dataVolume,
      networkId: network.networkId,
      companyName: network.companyName,
      deletedAt,
      expiresAt
    } },
    { upsert: true }
  );
  return expiresAt;
}

async function retainAnvilState(network, statesDir) {
  if (!network.statePath) throw new Error('Cannot retain an Anvil network without a state path.');
  if (!Deployment.db || Deployment.db.readyState !== 1) {
    throw new Error('MongoDB is required to retain Anvil state for one month.');
  }

  const absoluteStatePath = path.resolve(network.statePath);
  const absoluteStatesDir = path.resolve(statesDir);
  const expectedFile = `${network.networkId}.json`;
  if (path.dirname(absoluteStatePath) !== absoluteStatesDir ||
      path.basename(absoluteStatePath) !== expectedFile) {
    throw new Error(`Refusing to retain state outside the managed directory for "${network.networkId}".`);
  }

  const matchingFiles = (await fs.promises.readdir(absoluteStatesDir))
    .filter((entry) => entry === expectedFile || entry.startsWith(`${expectedFile}.`))
    .sort();
  if (matchingFiles.length === 0) return null;

  const deletedAt = new Date();
  const expiresAt = oneCalendarMonthAfter(deletedAt);
  const retentionDirectory = path.join(
    absoluteStatesDir,
    'retained',
    `${network.networkId}-${deletedAt.toISOString().replace(/[:.]/g, '-')}`
  );
  await fs.promises.mkdir(retentionDirectory, { recursive: true });

  const retainedFiles = [];
  try {
    for (const fileName of matchingFiles) {
      const source = path.join(absoluteStatesDir, fileName);
      const destination = path.join(retentionDirectory, fileName);
      await fs.promises.rename(source, destination);
      retainedFiles.push(destination);
    }
    await RetainedAnvilState.create({
      networkId: network.networkId,
      companyName: network.companyName,
      retentionDirectory,
      files: retainedFiles,
      deletedAt,
      expiresAt
    });
  } catch (err) {
    for (const retainedFile of retainedFiles) {
      await fs.promises.rename(
        retainedFile,
        path.join(absoluteStatesDir, path.basename(retainedFile))
      ).catch(() => {});
    }
    await fs.promises.rmdir(retentionDirectory).catch(() => {});
    throw err;
  }

  return expiresAt;
}

async function cleanupExpiredAnvilStates(statesDir, now = new Date()) {
  if (!Deployment.db || Deployment.db.readyState !== 1) {
    throw new Error('MongoDB is required to clean up retained Anvil state.');
  }
  const retentionRoot = path.resolve(statesDir, 'retained');
  const expired = await RetainedAnvilState.find({ expiresAt: { $lte: now } });
  for (const record of expired) {
    try {
      const retentionDirectory = path.resolve(record.retentionDirectory);
      const relative = path.relative(retentionRoot, retentionDirectory);
      if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
        throw new Error('Refusing to clean a directory outside the managed retention root.');
      }
      if (await Deployment.exists({ networkId: record.networkId })) continue;
      for (const retainedFile of record.files) {
        const resolvedFile = path.resolve(retainedFile);
        if (path.dirname(resolvedFile) !== retentionDirectory) {
          throw new Error('Refusing to remove a file outside its recorded retention directory.');
        }
        await fs.promises.unlink(resolvedFile).catch((err) => {
          if (err.code !== 'ENOENT') throw err;
        });
      }
      await fs.promises.rmdir(retentionDirectory);
      await RetainedAnvilState.deleteOne({ _id: record._id, expiresAt: { $lte: now } });
    } catch (err) {
      console.error(`[Anvil State Retention] Could not clean up "${record.retentionDirectory}":`, err.message);
    }
  }
}

async function reconcileRetainedAnvilStates(statesDir) {
  if (!Deployment.db || Deployment.db.readyState !== 1) {
    throw new Error('MongoDB is required to reconcile retained Anvil state.');
  }

  const retentionRoot = path.resolve(statesDir, 'retained');
  const records = await RetainedAnvilState.find({});
  let removed = 0;
  for (const record of records) {
    try {
      const retentionDirectory = path.resolve(record.retentionDirectory);
      const relative = path.relative(retentionRoot, retentionDirectory);
      if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
        throw new Error('Refusing to reconcile a directory outside the managed retention root.');
      }

      const fileExists = await Promise.all(record.files.map(async (retainedFile) => {
        const resolvedFile = path.resolve(retainedFile);
        if (path.dirname(resolvedFile) !== retentionDirectory) {
          throw new Error('Refusing to reconcile a file outside its recorded retention directory.');
        }
        return fs.promises.access(resolvedFile).then(() => true).catch((err) => {
          if (err.code === 'ENOENT') return false;
          throw err;
        });
      }));
      if (fileExists.length === 0 || fileExists.some(Boolean)) continue;

      const result = await RetainedAnvilState.deleteOne({ _id: record._id });
      if (result.deletedCount || result.acknowledged !== false) removed += 1;
    } catch (err) {
      console.error(`[Anvil State Retention] Could not reconcile "${record.retentionDirectory}":`, err.message);
    }
  }
  return removed;
}

async function cleanupExpiredVolumes(docker, now = new Date()) {
  if (!Deployment.db || Deployment.db.readyState !== 1) {
    throw new Error('MongoDB is required to clean up retained network volumes.');
  }
  const expired = await RetainedNetworkVolume.find({ expiresAt: { $lte: now } });
  for (const record of expired) {
    try {
      if (!VOLUME_PATTERN.test(record.volumeName)) {
        throw new Error('Refusing to remove an invalid volume name.');
      }
      if (await Deployment.exists({ dataVolume: record.volumeName })) {
        continue;
      }
      const volume = docker.getVolume(record.volumeName);
      let details;
      try {
        details = await volume.inspect();
      } catch (err) {
        if (err.statusCode !== 404) throw err;
      }
      if (details) {
        if (details.Labels?.['com.chainforger.managed'] !== 'network-state' ||
            details.Labels?.['com.chainforger.network-id'] !== record.networkId) {
          throw new Error('Refusing to remove a volume with mismatched ownership labels.');
        }
        await volume.remove();
      }
      await RetainedNetworkVolume.deleteOne({ _id: record._id, expiresAt: { $lte: now } });
    } catch (err) {
      console.error(`[Network Volumes] Could not clean up "${record.volumeName}":`, err.message);
    }
  }
}

function startVolumeCleanup(docker, statesDir) {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      await cleanupExpiredVolumes(docker);
      if (statesDir) {
        await reconcileRetainedAnvilStates(statesDir);
        await cleanupExpiredAnvilStates(statesDir);
      }
    } catch (err) {
      console.error('[Network Volumes] Retention cleanup failed:', err.message);
    } finally {
      running = false;
    }
  };
  run();
  const timer = setInterval(run, 60 * 60 * 1000);
  timer.unref();
}

module.exports = {
  ensureNetworkVolume, retainNetworkVolume, cleanupExpiredVolumes,
  retainAnvilState, cleanupExpiredAnvilStates, reconcileRetainedAnvilStates,
  startVolumeCleanup, oneCalendarMonthAfter
};
