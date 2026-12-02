import { clearStoredWalletSessions } from './walletSessionStorage';

/**
 * ChainForger Base HTTP & Auth Client
 * Manages API base URL, auth token storage, auto-expiration, and 401 interception.
 */

export const API_BASE_URL = import.meta.env.VITE_API_URL || '/api';

/**
 * Checks whether a given JWT token is expired or close to expiring (within 10s buffer).
 */
export const isTokenExpired = (token) => {
  if (!token || typeof token !== 'string') return true;
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return true;
    const encodedPayload = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const binaryPayload = atob(encodedPayload);
    const bytes = Uint8Array.from(binaryPayload, (c) => c.charCodeAt(0));
    const payload = JSON.parse(new TextDecoder().decode(bytes));
    if (!payload.exp) return false;
    // Expire 10 seconds early to avoid race conditions
    return Date.now() >= (payload.exp * 1000) - 10000;
  } catch {
    return true;
  }
};

/**
 * Retrieves the stored auth token, automatically purging it if expired.
 */
export const getAuthToken = () => {
  const token = localStorage.getItem('cfg_token');
  if (!token) return null;
  if (isTokenExpired(token)) {
    localStorage.removeItem('cfg_token');
    return null;
  }
  return token;
};

/**
 * Persists or removes auth token in localStorage.
 */
export const setAuthToken = (token) => {
  if (token && !isTokenExpired(token)) {
    localStorage.setItem('cfg_token', token);
  } else {
    localStorage.removeItem('cfg_token');
    clearStoredWalletSessions();
  }
};

/**
 * Decodes the full JWT payload without making a network call.
 */
const decodeTokenPayload = () => {
  const token = getAuthToken();
  if (!token) return null;
  try {
    const encodedPayload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const binaryPayload = atob(encodedPayload);
    const bytes = Uint8Array.from(binaryPayload, (character) => character.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
};

/**
 * Decodes the role from the stored JWT without making a network call.
 */
export const getAuthRole = () => decodeTokenPayload()?.role || null;

/**
 * Decodes the tier from the stored JWT (tier1_admin | tier2_owner | tier3_member).
 */
export const getAuthTier = () => {
  const payload = decodeTokenPayload();
  if (payload?.role === 'admin') return 'tier1_admin';
  return payload?.tier || null;
};

/**
 * Decodes granular permissions from the stored JWT.
 */
export const getAuthPermissions = () => {
  const payload = decodeTokenPayload();
  if (!payload) return null;
  return payload.permissions || {
    canCreateNetwork: true,
    canDeleteNetwork: true,
    canStopNetwork: true,
    canRestartNetwork: true,
    canViewLogs: true
  };
};

/**
 * Decodes the workspace type from the stored JWT (company | individual).
 */
export const getAuthWorkspaceType = () => decodeTokenPayload()?.workspaceType || null;

/**
 * Generates default request headers, attaching Authorization Bearer when token exists.
 */
export const getHeaders = () => {
  const headers = { 'Content-Type': 'application/json' };
  const token = getAuthToken();
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  return headers;
};

/**
 * Authenticated Fetch Wrapper
 * Attaches headers and intercepts 401 Unauthorized responses to clear stale sessions.
 */
export async function authFetch(url, options = {}) {
  const headers = {
    ...getHeaders(),
    ...(options.headers || {})
  };

  const res = await fetch(url, {
    ...options,
    headers
  });

  if (res.status === 401) {
    setAuthToken(null);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('auth:unauthorized'));
    }
  }

  return res;
}
