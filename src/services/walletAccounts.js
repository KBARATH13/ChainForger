const isUnsupportedMethod = (error) =>
  ['-32601', '4200'].includes(String(error?.code));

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
  return Array.isArray(accounts) ? accounts : [];
}
