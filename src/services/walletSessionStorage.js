const WALLET_SESSION_PREFIX = 'chainforger-wallet-session:';
const ACTIVE_WALLET_NETWORK_KEY = 'chainforger-active-wallet-network';

const storageKey = (networkId) => `${WALLET_SESSION_PREFIX}${networkId}`;

export function getStoredWalletSession(networkId) {
  const stored = localStorage.getItem(storageKey(networkId));
  if (!stored) return null;
  try {
    const parsed = JSON.parse(stored);
    return parsed?.id ? parsed : null;
  } catch {
    localStorage.removeItem(storageKey(networkId));
    return null;
  }
}

export function storeWalletSession(networkId, session) {
  localStorage.setItem(
    storageKey(networkId),
    JSON.stringify({
      id: session.id,
      expiresAt: session.expiresAt,
      ...(session.rpcUrl ? { rpcUrl: session.rpcUrl } : {})
    })
  );
  localStorage.setItem(ACTIVE_WALLET_NETWORK_KEY, networkId);
}

export function removeStoredWalletSession(networkId) {
  localStorage.removeItem(storageKey(networkId));
  if (localStorage.getItem(ACTIVE_WALLET_NETWORK_KEY) === networkId) {
    localStorage.removeItem(ACTIVE_WALLET_NETWORK_KEY);
  }
}

export function isActiveWalletNetwork(networkId) {
  return localStorage.getItem(ACTIVE_WALLET_NETWORK_KEY) === networkId;
}

export function clearActiveWalletNetwork(networkId) {
  if (!networkId || localStorage.getItem(ACTIVE_WALLET_NETWORK_KEY) === networkId) {
    localStorage.removeItem(ACTIVE_WALLET_NETWORK_KEY);
  }
}

export function clearStoredWalletSessions() {
  const keys = [];
  for (let index = 0; index < localStorage.length; index += 1) {
    const key = localStorage.key(index);
    if (key?.startsWith(WALLET_SESSION_PREFIX)) keys.push(key);
  }
  keys.forEach((key) => localStorage.removeItem(key));
  localStorage.removeItem(ACTIVE_WALLET_NETWORK_KEY);
}
