/**
 * ChainForger Network Management & Orchestration Service
 * Handles Anvil, Geth Docker, and Consortium cluster lifecycles, quotas, and logs.
 */
import { API_BASE_URL, authFetch, getAuthToken } from './client';

/**
 * Fetches real-time quota usage and category limits (3 per category).
 */
export async function fetchUserQuota() {
  if (!getAuthToken()) {
    return null;
  }
  const res = await authFetch(`${API_BASE_URL}/networks/quota`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to fetch user quota');
  }
  return data.quota;
}

/**
 * Lists all active networks for tenant (or all networks if admin).
 */
export async function fetchActiveNetworks(all = false) {
  if (!getAuthToken()) {
    return [];
  }
  const url = all ? `${API_BASE_URL}/networks?status=all` : `${API_BASE_URL}/networks`;
  const res = await authFetch(url);
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to fetch active networks');
  }
  return data.networks;
}

/**
 * Fetches full configuration and telemetry details for a single network.
 */
export async function fetchNetworkDetails(networkId) {
  const res = await authFetch(`${API_BASE_URL}/networks/${networkId}`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to fetch network details');
  }
  return data.network;
}

/**
 * Provisions and launches a new blockchain network (Public, Private, or Consortium).
 */
export async function deployNetwork(config) {
  const res = await authFetch(`${API_BASE_URL}/networks/deploy`, {
    method: 'POST',
    body: JSON.stringify(config)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Network deployment failed');
  }
  return data.network;
}

/**
 * Gracefully stops a running network instance.
 */
export async function stopNetwork(networkId) {
  const res = await authFetch(`${API_BASE_URL}/networks/${networkId}/stop`, {
    method: 'POST'
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to stop network');
  }
  return data;
}

/**
 * Restarts a stopped or starting network instance.
 */
export async function restartNetwork(networkId) {
  const res = await authFetch(`${API_BASE_URL}/networks/${networkId}/restart`, {
    method: 'POST'
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to restart network');
  }
  return data.network;
}

/**
 * Stops container/process and removes persistent deployment records.
 */
export async function deleteNetwork(networkId) {
  const res = await authFetch(`${API_BASE_URL}/networks/${networkId}`, {
    method: 'DELETE'
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to delete network');
  }
  return data;
}

/**
 * Fetches the recent 500 lines of stdout/stderr logs for a network instance.
 */
export async function fetchNetworkLogs(networkId) {
  const res = await authFetch(`${API_BASE_URL}/networks/${networkId}/logs`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to retrieve process logs');
  }
  return data.logs;
}

export async function createWalletGatewaySession(networkId, previousSessionId, walletAddress) {
  const res = await authFetch(`${API_BASE_URL}/networks/${networkId}/wallet-session`, {
    method: 'POST',
    body: JSON.stringify({
      ...(previousSessionId ? { previousSessionId } : {}),
      walletAddress
    })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to prepare MetaMask gateway access');
  }
  return data.session;
}

export async function revokeWalletGatewaySession(sessionId) {
  const res = await authFetch(`${API_BASE_URL}/networks/wallet-session/${sessionId}`, {
    method: 'DELETE'
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to disconnect MetaMask gateway access');
  }
  return data;
}

/**
 * Starts event indexing daemon for a network
 */
export async function startIndexer(networkId, rpcUrl, auditVaultAddress) {
  const res = await authFetch(`${API_BASE_URL}/indexer/start`, {
    method: 'POST',
    body: JSON.stringify({ networkId, rpcUrl, auditVaultAddress })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to start event indexer');
  }
  return data;
}
