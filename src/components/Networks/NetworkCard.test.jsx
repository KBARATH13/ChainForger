import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import NetworkCard from './NetworkCard';
import {
  createWalletGatewaySession,
  revokeWalletGatewaySession
} from '../../services/networkService';
import { fetchUserProfile } from '../../services/userService';

vi.mock('../../services/networkService', () => ({
  createWalletGatewaySession: vi.fn(),
  revokeWalletGatewaySession: vi.fn()
}));
vi.mock('../../services/userService', () => ({
  fetchUserProfile: vi.fn()
}));

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('NetworkCard gateway URL', () => {
  const network = {
    networkId: 'test-network',
    gatewayUrl: 'https://gateway.example.test/api/gateway/test-network',
    rpcUrl: 'http://127.0.0.1:4000/api/rpc/test-network',
    createdAt: '2026-01-01T00:00:00Z',
    status: 'running'
  };

  it('requires the selected MetaMask account to be linked in Profile', async () => {
    fetchUserProfile.mockResolvedValue({ walletAddress: null });
    vi.stubGlobal('ethereum', {
      request: vi.fn().mockResolvedValue(['0x1111111111111111111111111111111111111111'])
    });
    render(<NetworkCard network={network} />);

    fireEvent.click(screen.getByTitle('Connect MetaMask using a short-lived authenticated gateway grant'));

    expect(await screen.findByRole('alert')).toHaveTextContent('Connect a wallet in Profile');
    expect(createWalletGatewaySession).not.toHaveBeenCalled();
  });

  it('displays and copies the canonical gateway URL', async () => {
    const writeText = vi.fn().mockResolvedValue();
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    render(<NetworkCard network={network} />);

    expect(screen.getByText(network.gatewayUrl)).toBeInTheDocument();
    fireEvent.click(screen.getByTitle('Copy RPC'));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(network.gatewayUrl));
  });

  it('shows an error when the clipboard is unavailable', async () => {
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) } });
    render(<NetworkCard network={network} />);

    fireEvent.click(screen.getByTitle('Copy RPC'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not copy');
  });

  it('controls stop and restart independently for members', () => {
    const onStop = vi.fn();
    const onRestart = vi.fn();
    render(
      <NetworkCard
        network={network}
        userRole="developer"
        userTier="tier3_member"
        userPermissions={{
          canStopNetwork: true,
          canRestartNetwork: false
        }}
        onStop={onStop}
        onRestart={onRestart}
      />
    );

    expect(screen.getByTitle('Stop network')).toBeEnabled();
    expect(screen.getByTitle('Restart action restricted')).toBeDisabled();
    fireEvent.click(screen.getByTitle('Stop network'));
    expect(onStop).toHaveBeenCalledOnce();
    expect(onRestart).not.toHaveBeenCalled();
  });

  it('connects and disconnects MetaMask using a revocable gateway grant', async () => {
    fetchUserProfile.mockResolvedValue({
      walletAddress: '0x1111111111111111111111111111111111111111'
    });
    createWalletGatewaySession.mockResolvedValue({
      id: 'wallet-session-1',
      expiresAt: '2099-01-01T00:00:00Z',
      chainIdHex: '0x539',
      networkName: 'ChainForger private test-network',
      nativeCurrency: { name: 'ChainForger Ether', symbol: 'CFE', decimals: 18 },
      rpcUrl: 'https://gateway.example.test/api/gateway/test-network?gatewayToken=secret'
    });
    revokeWalletGatewaySession.mockResolvedValue({ success: true });
    const request = vi.fn(async ({ method }) => {
      if (method === 'eth_requestAccounts') return ['0x1111111111111111111111111111111111111111'];
      if (method === 'eth_chainId') return '0x539';
      if (method === 'eth_accounts') return ['0x1111111111111111111111111111111111111111'];
      if (method === 'eth_getBalance') return '0xde0b6b3a7640000';
      return [];
    });
    vi.stubGlobal('ethereum', { request });

    render(<NetworkCard network={network} />);
    fireEvent.click(screen.getByTitle('Connect MetaMask using a short-lived authenticated gateway grant'));
    await waitFor(() => expect(request).toHaveBeenCalledWith({
      method: 'wallet_switchEthereumChain',
      params: [{ chainId: '0x539' }]
    }));
    expect(createWalletGatewaySession).toHaveBeenCalledWith(
      network.networkId,
      undefined,
      '0x1111111111111111111111111111111111111111'
    );
    expect(await screen.findByTitle(
      'Revoke this short-lived MetaMask gateway grant',
      {},
      { timeout: 6000 }
    )).toBeInTheDocument();

    fireEvent.click(screen.getByTitle('Revoke this short-lived MetaMask gateway grant'));
    await waitFor(() => expect(revokeWalletGatewaySession).toHaveBeenCalledWith('wallet-session-1'));
    expect(localStorage.getItem('chainforger-active-wallet-network')).toBeNull();
    expect(JSON.parse(localStorage.getItem('chainforger-wallet-session:test-network')).id)
      .toBe('wallet-session-1');
  });

  it('does not create a gateway grant when no wallet is available', () => {
    render(<NetworkCard network={network} />);
    fireEvent.click(screen.getByTitle('Connect MetaMask using a short-lived authenticated gateway grant'));
    expect(createWalletGatewaySession).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('not detected');
  });

  it('disconnects a previous network grant when another network is connected', async () => {
    fetchUserProfile.mockResolvedValue({
      walletAddress: '0x1111111111111111111111111111111111111111'
    });
    createWalletGatewaySession.mockResolvedValue({
      id: 'wallet-session-new',
      expiresAt: '2099-01-01T00:00:00Z',
      chainIdHex: '0x540',
      networkName: 'ChainForger public another-network',
      nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
      rpcUrl: 'https://gateway.example.test/api/gateway/another-network?gatewayToken=secret'
    });
    localStorage.setItem(
      'chainforger-wallet-session:test-network',
      JSON.stringify({ id: 'wallet-session-old', expiresAt: '2099-01-01T00:00:00Z' })
    );
    localStorage.setItem('chainforger-active-wallet-network', 'test-network');
    vi.stubGlobal('ethereum', {
      request: vi.fn(async ({ method }) => {
        if (method === 'eth_requestAccounts') return ['0x1111111111111111111111111111111111111111'];
        if (method === 'eth_chainId') return '0x540';
        if (method === 'eth_accounts') return ['0x1111111111111111111111111111111111111111'];
        if (method === 'eth_getBalance') return '0xde0b6b3a7640000';
        return [];
      })
    });
    render(
      <>
        <NetworkCard network={network} />
        <NetworkCard network={{ ...network, networkId: 'another-network' }} />
      </>
    );
    fireEvent.click(screen.getByTitle('Connect MetaMask using a short-lived authenticated gateway grant'));

    await waitFor(() => expect(createWalletGatewaySession).toHaveBeenCalledWith(
      'another-network',
      undefined,
      '0x1111111111111111111111111111111111111111'
    ));
    expect(localStorage.getItem('chainforger-wallet-session:test-network')).not.toBeNull();
    expect(localStorage.getItem('chainforger-wallet-session:another-network')).not.toBeNull();
  });

  it('explains a stale MetaMask chain symbol conflict and revokes the grant', async () => {
    fetchUserProfile.mockResolvedValue({
      walletAddress: '0x1111111111111111111111111111111111111111'
    });
    createWalletGatewaySession.mockResolvedValue({
      id: 'wallet-session-conflict',
      expiresAt: '2099-01-01T00:00:00Z',
      chainIdHex: '0x539',
      networkName: 'ChainForger private test-network',
      nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
      rpcUrl: 'https://gateway.example.test/api/gateway/test-network?gatewayToken=secret'
    });
    revokeWalletGatewaySession.mockResolvedValue({ success: true });
    const conflict = Object.assign(new Error(
      'nativeCurrency.symbol does not match currency symbol for a network with the same chainId'
    ), { code: -32602 });
    vi.stubGlobal('ethereum', {
      request: vi.fn()
        .mockResolvedValueOnce(['0x1111111111111111111111111111111111111111'])
        .mockRejectedValueOnce(conflict)
    });

    render(<NetworkCard network={network} />);
    fireEvent.click(screen.getByTitle('Connect MetaMask using a short-lived authenticated gateway grant'));

    expect(await screen.findByRole('alert')).toHaveTextContent('Remove that custom network');
    await waitFor(() => expect(revokeWalletGatewaySession).toHaveBeenCalledWith('wallet-session-conflict'));
  });

  it('rejects a stale MetaMask connection when the verified chain ID is wrong', { timeout: 7000 }, async () => {
    fetchUserProfile.mockResolvedValue({
      walletAddress: '0x1111111111111111111111111111111111111111'
    });
    createWalletGatewaySession.mockResolvedValue({
      id: 'wallet-session-stale',
      expiresAt: '2099-01-01T00:00:00Z',
      chainIdHex: '0x539',
      networkName: 'ChainForger public test-network',
      nativeCurrency: { name: 'ChainForger Ether', symbol: 'CFE', decimals: 18 },
      rpcUrl: 'https://gateway.example.test/api/gateway/test-network?gatewayToken=stale'
    });
    revokeWalletGatewaySession.mockResolvedValue({ success: true });
    vi.stubGlobal('ethereum', {
      request: vi.fn(async ({ method }) => {
        if (method === 'eth_requestAccounts') return ['0x1111111111111111111111111111111111111111'];
        if (method === 'eth_chainId') return '0x7a69';
        return [];
      })
    });

    render(<NetworkCard network={network} />);
    fireEvent.click(screen.getByTitle('Connect MetaMask using a short-lived authenticated gateway grant'));

    expect(await screen.findByRole('alert', {}, { timeout: 6000 }))
      .toHaveTextContent('still connected to chain 0x7a69');
    await waitFor(() => expect(revokeWalletGatewaySession).toHaveBeenCalledWith('wallet-session-stale'));
    expect(screen.queryByTitle('Revoke this short-lived MetaMask gateway grant')).not.toBeInTheDocument();
  });

  it('shows a remediation message when MetaMask uses an unauthorized stale RPC grant', async () => {
    fetchUserProfile.mockResolvedValue({
      walletAddress: '0x1111111111111111111111111111111111111111'
    });
    createWalletGatewaySession.mockResolvedValue({
      id: 'wallet-session-unauthorized',
      expiresAt: '2099-01-01T00:00:00Z',
      chainIdHex: '0x539',
      networkName: 'ChainForger public test-network',
      nativeCurrency: { name: 'ChainForger Ether', symbol: 'CFE', decimals: 18 },
      rpcUrl: 'https://gateway.example.test/api/gateway/test-network?gatewayToken=expired'
    });
    revokeWalletGatewaySession.mockResolvedValue({ success: true });
    vi.stubGlobal('ethereum', {
      request: vi.fn(async ({ method }) => {
        if (method === 'eth_requestAccounts') return ['0x1111111111111111111111111111111111111111'];
        if (method === 'eth_getBalance') throw new Error('Unauthorized');
        if (method === 'eth_chainId') return '0x539';
        if (method === 'eth_accounts') return ['0x1111111111111111111111111111111111111111'];
        return [];
      })
    });

    render(<NetworkCard network={network} />);
    fireEvent.click(screen.getByTitle('Connect MetaMask using a short-lived authenticated gateway grant'));

    expect(await screen.findByRole('alert')).toHaveTextContent('Remove this ChainForger custom network');
    await waitFor(() => expect(revokeWalletGatewaySession).toHaveBeenCalledWith('wallet-session-unauthorized'));
  });

  it('reactivates the saved RPC grant when switching back to a previous network', async () => {
    fetchUserProfile.mockResolvedValue({
      walletAddress: '0x1111111111111111111111111111111111111111'
    });
    localStorage.setItem(
      'chainforger-wallet-session:test-network',
      JSON.stringify({
        id: 'wallet-session-saved',
        expiresAt: '2099-01-01T00:00:00Z',
        rpcUrl: 'https://gateway.example.test/api/gateway/test-network?gatewayToken=saved'
      })
    );
    localStorage.setItem('chainforger-active-wallet-network', 'test-network');
    createWalletGatewaySession.mockResolvedValue({
      id: 'wallet-session-saved',
      reused: true,
      expiresAt: '2099-01-01T00:00:00Z',
      rpcUrl: null,
      chainIdHex: '0x539',
      networkName: 'ChainForger public test-network',
      nativeCurrency: { name: 'ChainForger Ether', symbol: 'CFE', decimals: 18 }
    });
    const request = vi.fn(async ({ method }) => {
      if (method === 'eth_requestAccounts') return ['0x1111111111111111111111111111111111111111'];
      if (method === 'eth_chainId') return '0x539';
      if (method === 'eth_accounts') return ['0x1111111111111111111111111111111111111111'];
      if (method === 'eth_getBalance') return '0xde0b6b3a7640000';
      return [];
    });
    vi.stubGlobal('ethereum', { request });

    render(<NetworkCard network={network} />);
    fireEvent(window, new CustomEvent('chainforger-wallet-session-changed', {
      detail: { networkId: 'another-network', sessionId: 'wallet-session-new' }
    }));
    fireEvent.click(screen.getByTitle('Connect MetaMask using a short-lived authenticated gateway grant'));

    await waitFor(() => expect(createWalletGatewaySession).toHaveBeenCalledWith(
      network.networkId,
      'wallet-session-saved',
      '0x1111111111111111111111111111111111111111'
    ));
    expect(request).toHaveBeenCalledWith(expect.objectContaining({
      method: 'wallet_addEthereumChain',
      params: [expect.objectContaining({
        chainId: '0x539',
        rpcUrls: [expect.stringMatching(
          /^https:\/\/gateway\.example\.test\/api\/gateway\/test-network\?gatewayToken=saved&cfConnect=/
        )]
      })]
    }));
    expect(await screen.findByTitle(
      'Revoke this short-lived MetaMask gateway grant',
      {},
      { timeout: 6000 }
    )).toBeInTheDocument();
  });

  it('reactivates an expired saved grant so MetaMask can keep the same RPC URL', async () => {
    localStorage.setItem(
      'chainforger-wallet-session:test-network',
      JSON.stringify({
        id: 'wallet-session-expired',
        expiresAt: '2020-01-01T00:00:00Z',
        rpcUrl: 'https://gateway.example.test/api/gateway/test-network?gatewayToken=expired'
      })
    );
    localStorage.setItem('chainforger-active-wallet-network', 'test-network');
    createWalletGatewaySession.mockResolvedValue({
      id: 'wallet-session-expired',
      reused: true,
      expiresAt: '2099-01-01T00:00:00Z',
      rpcUrl: null,
      chainIdHex: '0x539',
      networkName: 'ChainForger public test-network',
      nativeCurrency: { name: 'ChainForger Ether', symbol: 'CFE', decimals: 18 }
    });
    fetchUserProfile.mockResolvedValue({
      walletAddress: '0x1111111111111111111111111111111111111111'
    });
    vi.stubGlobal('ethereum', {
      request: vi.fn(async ({ method }) => {
        if (method === 'eth_requestAccounts' || method === 'eth_accounts') {
          return ['0x1111111111111111111111111111111111111111'];
        }
        if (method === 'eth_chainId') return '0x539';
        if (method === 'eth_getBalance') return '0xde0b6b3a7640000';
        return [];
      })
    });

    render(<NetworkCard network={network} />);
    fireEvent.click(screen.getByTitle('Connect MetaMask using a short-lived authenticated gateway grant'));

    await waitFor(() => expect(createWalletGatewaySession).toHaveBeenCalledWith(
      network.networkId,
      'wallet-session-expired',
      '0x1111111111111111111111111111111111111111'
    ));
    expect(await screen.findByTitle('Revoke this short-lived MetaMask gateway grant')).toBeInTheDocument();
  });

  it('waits for MetaMask to finish switching before validating the selected network', async () => {
    fetchUserProfile.mockResolvedValue({
      walletAddress: '0x1111111111111111111111111111111111111111'
    });
    createWalletGatewaySession.mockResolvedValue({
      id: 'wallet-session-switch',
      expiresAt: '2099-01-01T00:00:00Z',
      chainIdHex: '0x539',
      networkName: 'ChainForger public test-network',
      nativeCurrency: { name: 'ChainForger Ether', symbol: 'CFE', decimals: 18 },
      rpcUrl: 'https://gateway.example.test/api/gateway/test-network?gatewayToken=switch'
    });
    let chainChecks = 0;
    vi.stubGlobal('ethereum', {
      request: vi.fn(async ({ method }) => {
        if (method === 'eth_requestAccounts' || method === 'eth_accounts') {
          return ['0x1111111111111111111111111111111111111111'];
        }
        if (method === 'eth_chainId') {
          chainChecks += 1;
          return chainChecks < 3 ? '0x540' : '0x539';
        }
        if (method === 'eth_getBalance') return '0xde0b6b3a7640000';
        return [];
      })
    });

    render(<NetworkCard network={network} />);
    fireEvent.click(screen.getByTitle('Connect MetaMask using a short-lived authenticated gateway grant'));

    expect(await screen.findByTitle('Revoke this short-lived MetaMask gateway grant')).toBeInTheDocument();
    expect(chainChecks).toBe(3);
  });

  it('retries the MetaMask switch until the requested environment becomes active', async () => {
    fetchUserProfile.mockResolvedValue({
      walletAddress: '0x1111111111111111111111111111111111111111'
    });
    createWalletGatewaySession.mockResolvedValue({
      id: 'wallet-session-retry-switch',
      expiresAt: '2099-01-01T00:00:00Z',
      chainIdHex: '0x539',
      networkName: 'ChainForger public test-network',
      nativeCurrency: { name: 'ChainForger Ether', symbol: 'CFE', decimals: 18 },
      rpcUrl: 'https://gateway.example.test/api/gateway/test-network?gatewayToken=retry'
    });
    let chainChecks = 0;
    const request = vi.fn(async ({ method }) => {
      if (method === 'eth_requestAccounts' || method === 'eth_accounts') {
        return ['0x1111111111111111111111111111111111111111'];
      }
      if (method === 'eth_chainId') {
        chainChecks += 1;
        return chainChecks < 8 ? '0x540' : '0x539';
      }
      if (method === 'eth_getBalance') return '0xde0b6b3a7640000';
      return [];
    });
    vi.stubGlobal('ethereum', { request });

    render(<NetworkCard network={network} />);
    fireEvent.click(screen.getByTitle('Connect MetaMask using a short-lived authenticated gateway grant'));

    expect(await screen.findByTitle(
      'Revoke this short-lived MetaMask gateway grant',
      {},
      { timeout: 6000 }
    )).toBeInTheDocument();
    expect(request.mock.calls.filter(([call]) =>
      call.method === 'wallet_switchEthereumChain'
    ).length).toBeGreaterThan(1);
  });

  it('keeps the cached grant id after a connection failure so reconnect can reactivate its URL', async () => {
    fetchUserProfile.mockResolvedValue({
      walletAddress: '0x1111111111111111111111111111111111111111'
    });
    createWalletGatewaySession.mockResolvedValue({
      id: 'wallet-session-retry',
      expiresAt: '2099-01-01T00:00:00Z',
      chainIdHex: '0x539',
      networkName: 'ChainForger public test-network',
      nativeCurrency: { name: 'ChainForger Ether', symbol: 'CFE', decimals: 18 },
      rpcUrl: 'https://gateway.example.test/api/gateway/test-network?gatewayToken=stable'
    });
    revokeWalletGatewaySession.mockResolvedValue({ success: true });
    vi.stubGlobal('ethereum', {
      request: vi.fn(async ({ method }) => {
        if (method === 'eth_requestAccounts') return ['0x1111111111111111111111111111111111111111'];
        if (method === 'eth_chainId') return '0x539';
        if (method === 'eth_accounts') return ['0x1111111111111111111111111111111111111111'];
        if (method === 'eth_getBalance') throw new Error('Unauthorized');
        return [];
      })
    });

    render(<NetworkCard network={network} />);
    fireEvent.click(screen.getByTitle('Connect MetaMask using a short-lived authenticated gateway grant'));
    await screen.findByRole('alert');

    expect(JSON.parse(localStorage.getItem('chainforger-wallet-session:test-network')).id)
      .toBe('wallet-session-retry');
    expect(localStorage.getItem('chainforger-active-wallet-network')).toBeNull();
  });

  it('shows only the persisted active network as connected after refresh', () => {
    const expiresAt = '2099-01-01T00:00:00Z';
    localStorage.setItem(
      'chainforger-wallet-session:test-network',
      JSON.stringify({ id: 'wallet-session-test', expiresAt })
    );
    localStorage.setItem(
      'chainforger-wallet-session:another-network',
      JSON.stringify({ id: 'wallet-session-another', expiresAt })
    );
    localStorage.setItem('chainforger-active-wallet-network', 'another-network');

    render(
      <>
        <NetworkCard network={network} />
        <NetworkCard network={{ ...network, networkId: 'another-network' }} />
      </>
    );

    expect(screen.getAllByTitle('Connect MetaMask using a short-lived authenticated gateway grant')).toHaveLength(1);
    expect(screen.getAllByTitle('Revoke this short-lived MetaMask gateway grant')).toHaveLength(1);
  });
});
