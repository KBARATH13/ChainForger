import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import WalletConnect from './WalletConnect';

describe('WalletConnect account selection', () => {
  it('lets the user select an exposed account or open the wallet account chooser', () => {
    const accounts = [
      '0x1111111111111111111111111111111111111111',
      '0x2222222222222222222222222222222222222222'
    ];
    const setSelectedWalletAddress = vi.fn();
    const onChooseWalletAccount = vi.fn();
    const onSiweSubmit = vi.fn();

    render(
      <WalletConnect
        mode="login"
        fieldErrors={{}}
        loading={false}
        walletAccounts={accounts}
        selectedWalletAddress={accounts[0]}
        setSelectedWalletAddress={setSelectedWalletAddress}
        onChooseWalletAccount={onChooseWalletAccount}
        onSiweSubmit={onSiweSubmit}
      />
    );

    fireEvent.change(screen.getByLabelText('Choose wallet account'), {
      target: { value: accounts[1] }
    });
    expect(setSelectedWalletAddress).toHaveBeenCalledWith(accounts[1]);

    fireEvent.click(screen.getByRole('button', { name: 'Choose a different account in wallet' }));
    expect(onChooseWalletAccount).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole('button', { name: 'Sign in with selected account' }));
    expect(onSiweSubmit).toHaveBeenCalledOnce();
  });
});
