/**
 * ChainForger Authentication Service
 * Covers Web2 email/password, Web3 SIWE wallet auth, and session refresh.
 */
import {
  API_BASE_URL,
  authFetch,
  setAuthToken,
  getAuthToken,
  getAuthRole,
  getAuthTier,
  getAuthPermissions,
  getAuthWorkspaceType,
  isTokenExpired
} from './client';

export { getAuthToken, setAuthToken, getAuthRole, getAuthTier, getAuthPermissions, getAuthWorkspaceType, isTokenExpired };

/**
 * Standard Web2 email & password login
 */
export async function loginUser(credentials) {
  const res = await fetch(`${API_BASE_URL}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(credentials)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) {
    throw new Error(data.error || `Login failed with HTTP status ${res.status}`);
  }
  setAuthToken(data.token);
  return data;
}

/**
 * Standard Web2 email & password registration
 */
export async function registerUser(payload) {
  const res = await fetch(`${API_BASE_URL}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) {
    throw new Error(data.error || `Registration failed with HTTP status ${res.status}`);
  }
  setAuthToken(data.token);
  return data;
}

/**
 * Fetches cryptographic SIWE nonce for an address
 */
export async function getSiweNonce(address) {
  const res = await fetch(`${API_BASE_URL}/auth/nonce?address=${encodeURIComponent(address)}`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to fetch SIWE nonce');
  }
  return data.nonce;
}

/**
 * Verifies signed message challenge for Web3 wallet login
 */
export async function verifySiwe(payload) {
  const res = await fetch(`${API_BASE_URL}/auth/web3-login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Wallet verification failed');
  }
  setAuthToken(data.token);
  return data;
}

/**
 * Registers a new organization account bound to a wallet address
 */
export async function registerWallet(payload) {
  const res = await fetch(`${API_BASE_URL}/auth/wallet-register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Wallet registration failed');
  }
  setAuthToken(data.token);
  return data;
}

/**
 * Renews an existing valid token, extending session by 7 days
 */
export async function refreshToken() {
  const res = await authFetch(`${API_BASE_URL}/auth/refresh`, {
    method: 'POST'
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to refresh token');
  }
  if (data.token) {
    setAuthToken(data.token);
  }
  return data;
}
