import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ProfileView from './ProfileView';
import { requestWalletAccounts } from '../services/walletAccounts';
import {
  fetchUserProfile,
  fetchWalletLinkNonce,
  linkWalletAddress
} from '../services/userService';

const { signMessage } = vi.hoisted(() => ({
  signMessage: vi.fn()
}));

vi.mock('../services/walletAccounts', () => ({
  requestWalletAccounts: vi.fn()
}));

vi.mock('../services/userService', () => ({
  fetchUserProfile: vi.fn(),
  fetchWalletLinkNonce: vi.fn(),
  linkWalletAddress: vi.fn()
}));

vi.mock('ethers', () => ({
  ethers: {
    getAddress: (address) => address,
    BrowserProvider: class {
      async getSigner() {
        return { signMessage };
      }
    }
  }
}));

const profile = {
  id: 'owner-1',
  email: 'owner@example.com',
  companyName: 'Example Workspace',
  role: 'developer',
  tier: 'tier2_owner',
  workspaceType: 'company',
  membershipStatus: 'active',
  permissions: {
    canCreateNetwork: true,
    canDeleteNetwork: true,
    canStopNetwork: true,
    canRestartNetwork: true,
    canViewLogs: false
  },
  walletAddress: null,
  createdAt: '2026-01-01T00:00:00.000Z'
};

beforeEach(() => {
  window.ethereum = {};
  fetchUserProfile.mockResolvedValue(profile);
  requestWalletAccounts.mockResolvedValue([
    '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC'
  ]);
  fetchWalletLinkNonce.mockResolvedValue('0123456789abcdef0123456789abcdef');
  signMessage.mockResolvedValue('0xsigned');
  linkWalletAddress.mockResolvedValue({
    success: true,
    walletAddress: '0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc'
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  delete window.ethereum;
});

describe('profile wallet connection', () => {
  it('shows account abilities and securely links a selected wallet', async () => {
    render(<ProfileView />);

    expect(await screen.findByText('Tier 2 · Workspace Owner')).toBeInTheDocument();
    expect(screen.getByText('company owner')).toBeInTheDocument();
    expect(screen.getByText('01/01/2026')).toBeInTheDocument();
    expect(screen.getByText('View network logs').closest('.profile-permission')).toHaveTextContent('Restricted');
    expect(screen.getByText('Deploy networks').closest('.profile-permission')).toHaveTextContent('Allowed');

    fireEvent.click(screen.getByRole('button', { name: 'Connect wallet' }));
    expect(await screen.findByLabelText('Wallet account')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Link wallet & enable sign-in' }));

    await waitFor(() => expect(linkWalletAddress).toHaveBeenCalledOnce());
    expect(fetchWalletLinkNonce).toHaveBeenCalledWith('0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC');
    const payload = linkWalletAddress.mock.calls[0][0];
    expect(payload.walletAddress).toBe('0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC');
    expect(payload.message).toContain('Link this wallet to your ChainForger account');
    expect(payload.signature).toBe('0xsigned');
    expect(await screen.findByText('Wallet connected. You can now sign in with this wallet address.')).toBeInTheDocument();
  });

  it.each([
    ['tier2_owner', 'company', 'company owner'],
    ['tier2_owner', 'individual', 'individual developer'],
    ['tier3_member', 'company', 'developer']
  ])('shows the profile role for %s in a %s workspace', async (tier, workspaceType, expectedRole) => {
    fetchUserProfile.mockResolvedValue({
      ...profile,
      tier,
      workspaceType
    });

    render(<ProfileView />);

    expect(await screen.findByText(expectedRole)).toBeInTheDocument();
  });

  it('preserves the auditor role in the profile', async () => {
    fetchUserProfile.mockResolvedValue({
      ...profile,
      role: 'auditor',
      tier: 'tier3_member'
    });

    render(<ProfileView />);

    expect(await screen.findByText('auditor')).toBeInTheDocument();
  });

  it('does not request a signature when the wallet is already owned by another account', async () => {
    fetchWalletLinkNonce.mockRejectedValue(
      new Error('This wallet address is already linked to another user account.')
    );
    render(<ProfileView />);

    fireEvent.click(await screen.findByRole('button', { name: 'Connect wallet' }));
    await screen.findByLabelText('Wallet account');
    fireEvent.click(screen.getByRole('button', { name: 'Link wallet & enable sign-in' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Wallet connection failed');
    expect(alert).toHaveTextContent('This wallet address is already linked to another user account.');
    expect(signMessage).not.toHaveBeenCalled();
    expect(linkWalletAddress).not.toHaveBeenCalled();
  });
});
