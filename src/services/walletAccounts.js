import { ethers } from 'ethers';

const isUnsupportedMethod = (error) =>
  ['-32601', '4200'].includes(String(error?.code));

export function normalizeWalletAccounts(accounts) {
  if (!Array.isArray(accounts)) return [];

  return [...new Set(
    accounts
      .filter((account) => typeof account === 'string' && ethers.isAddress(account))
      .map((account) => ethers.getAddress(account))
  )];
}

export async function requestWalletAccounts(walletProvider) {
  try {
    await walletProvider.request({
      method: 'wallet_requestPermissions',
      params: [{ eth_accounts: {} }]
    });
  } catch (error) {
    if (!isUnsupportedMethod(error)) throw error;
    await walletProvider.request({ method: 'eth_requestAccounts' });
  }

  const accounts = await walletProvider.request({ method: 'eth_accounts' });
  return normalizeWalletAccounts(accounts);
}
