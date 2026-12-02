const VOLUME_PATTERN = /^chainforger-network-([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/;

function bridgeName(network) {
  const match = VOLUME_PATTERN.exec(network.dataVolume || '');
  if (!match) throw new Error('A valid dedicated network volume is required for the Docker bridge.');
  return `chainforger-isolated-${match[1]}`;
}

function bridgeSubnet(network) {
  const match = VOLUME_PATTERN.exec(network.dataVolume || '');
  if (!match) throw new Error('A valid dedicated network volume is required for the Docker bridge.');
  const octets = match[1].replaceAll('-', '').match(/.{2}/g).slice(0, 2)
    .map((part) => parseInt(part, 16));
  return `10.${128 + (octets[0] % 64)}.${octets[1]}.0/24`;
}

function assertOwnedBridge(details, network, { allowAttached = false } = {}) {
  if (details.Labels?.['com.chainforger.managed'] !== 'network-bridge' ||
      details.Labels?.['com.chainforger.network-id'] !== network.networkId ||
      details.Labels?.['com.chainforger.volume'] !== network.dataVolume) {
    throw new Error(`Docker bridge "${details.Name}" is not owned by network "${network.networkId}".`);
  }
  if (details.Driver !== 'bridge' || details.Internal) {
    throw new Error(`Docker bridge "${details.Name}" is not configured for host RPC publishing.`);
  }
  if (!allowAttached && Object.keys(details.Containers || {}).length > 0) {
    throw new Error(`Docker bridge "${details.Name}" still has attached containers.`);
  }
}

async function inspectNetworkBridge(docker, network) {
  const details = await docker.getNetwork(bridgeName(network)).inspect();
  assertOwnedBridge(details, network, { allowAttached: true });
  return details;
}

async function ensureNetworkBridge(docker, network) {
  const name = bridgeName(network);
  let details;
  try {
    details = await docker.getNetwork(name).inspect();
  } catch (err) {
    if (err.statusCode !== 404) throw err;
    const bridge = await docker.createNetwork({
      Name: name,
      Driver: 'bridge',
      IPAM: {
        Driver: 'default',
        Config: [{ Subnet: bridgeSubnet(network) }]
      },
      Labels: {
        'com.chainforger.managed': 'network-bridge',
        'com.chainforger.network-id': network.networkId,
        'com.chainforger.volume': network.dataVolume
      }
    });
    details = await bridge.inspect();
  }
  assertOwnedBridge(details, network);
  return name;
}

async function removeNetworkBridge(docker, network) {
  if (!network.dataVolume) return;
  const name = bridgeName(network);
  const bridge = docker.getNetwork(name);
  let details;
  try {
    details = await bridge.inspect();
  } catch (err) {
    if (err.statusCode === 404) return;
    throw err;
  }
  assertOwnedBridge(details, network);
  await bridge.remove();
}

module.exports = { ensureNetworkBridge, removeNetworkBridge, inspectNetworkBridge };
