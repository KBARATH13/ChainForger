import { describe, expect, it, vi } from 'vitest';
import { normalizeWalletAccounts, requestWalletAccounts } from './walletAccounts';

describe('normalizeWalletAccounts', () => {
  it('converts lowercase wallet accounts to EIP-55 checksummed addresses', () => {
    expect(normalizeWalletAccounts([
      '0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc',
      '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC',
      'not-an-address'
    ])).toEqual([
      '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC'
    ]);
  });
});

describe('requestWalletAccounts', () => {
  it('requests account-selection permission before returning exposed accounts', async () => {
    const accounts = ['0x1111111111111111111111111111111111111111'];
    const request = vi.fn().mockResolvedValueOnce([]).mockResolvedValueOnce(accounts);

    await expect(requestWalletAccounts({ request })).resolves.toEqual(accounts);
    expect(request).toHaveBeenNthCalledWith(1, {
      method: 'wallet_requestPermissions',
      params: [{ eth_accounts: {} }]
    });
    expect(request).toHaveBeenNthCalledWith(2, { method: 'eth_accounts' });
  });

  it('falls back to eth_requestAccounts when permission requests are unsupported', async () => {
    const accounts = ['0x2222222222222222222222222222222222222222'];
    const request = vi.fn()
      .mockRejectedValueOnce({ code: 4200 })
      .mockResolvedValueOnce(accounts)
      .mockResolvedValueOnce(accounts);

    await expect(requestWalletAccounts({ request })).resolves.toEqual(accounts);
    expect(request).toHaveBeenNthCalledWith(2, { method: 'eth_requestAccounts' });
    expect(request).toHaveBeenNthCalledWith(3, { method: 'eth_accounts' });
  });

  it('does not continue when the user rejects wallet account access', async () => {
    const request = vi.fn().mockRejectedValue({ code: 4001 });

    await expect(requestWalletAccounts({ request })).rejects.toMatchObject({ code: 4001 });
    expect(request).toHaveBeenCalledTimes(1);
  });
});
