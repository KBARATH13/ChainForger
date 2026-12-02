/**
 * ChainForger User & Organization Management Service
 * Covers profile retrieval, team member management, and API key rotation.
 */
import { API_BASE_URL, authFetch } from './client';

/**
 * Retrieves the current authenticated user's profile
 */
export async function fetchUserProfile() {
  const res = await authFetch(`${API_BASE_URL}/users/profile`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to fetch user profile');
  }
  return data.user;
}

/**
 * Rotates the live organization API key
 */
export async function rotateApiKey() {
  const res = await authFetch(`${API_BASE_URL}/users/api-key/rotate`, {
    method: 'POST'
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to rotate API key');
  }
  return data.apiKey;
}

/**
 * Fetches the current workspace team, or the global directory for Tier 1 admins
 */
export async function fetchTeamMembers() {
  const res = await authFetch(`${API_BASE_URL}/users/team`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to fetch team members');
  }
  const teamList = Array.isArray(data.team) ? data.team : [];
  teamList.inviteCode = data.inviteCode || null;
  return teamList;
}

/**
 * Invites a new collaborator (employee, friend, co-developer) to the workspace via Email or Web3 Wallet
 */
export async function inviteTeamMember(arg1, arg2, arg3) {
  const payload = typeof arg1 === 'object' && arg1 !== null
    ? arg1
    : { email: arg1, role: arg2, permissions: arg3 };

  const res = await authFetch(`${API_BASE_URL}/users/team/invite`, {
    method: 'POST',
    body: JSON.stringify(payload)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to invite team member');
  }
  return data.user;
}

/**
 * Starts a one-time SIWE challenge for linking a wallet
 */
export async function fetchWalletLinkNonce(walletAddress) {
  const res = await authFetch(`${API_BASE_URL}/users/link-wallet/nonce`, {
    method: 'POST',
    body: JSON.stringify({ walletAddress })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to start wallet connection');
  }
  return data.nonce;
}

/**
 * Binds an Ethereum wallet after proving ownership with SIWE
 */
export async function linkWalletAddress(payload) {
  const res = await authFetch(`${API_BASE_URL}/users/link-wallet`, {
    method: 'POST',
    body: JSON.stringify(payload)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to link wallet address');
  }
  return data;
}

/**
 * Updates granular permissions for a Tier 3 collaborator
 */
export async function updateMemberPermissions(userId, permissions) {
  const res = await authFetch(`${API_BASE_URL}/users/team/${userId}/permissions`, {
    method: 'POST',
    body: JSON.stringify(permissions)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to update permissions');
  }
  return data.permissions;
}

/**
 * Immediately revokes a Tier 3 collaborator's access
 */
export async function revokeMemberAccess(userId) {
  const res = await authFetch(`${API_BASE_URL}/users/team/${userId}/revoke`, {
    method: 'POST'
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to revoke member access');
  }
  return data;
}

/**
 * Restores a previously revoked collaborator's access
 */
export async function restoreMemberAccess(userId) {
  const res = await authFetch(`${API_BASE_URL}/users/team/${userId}/restore`, {
    method: 'POST'
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to restore member access');
  }
  return data;
}
