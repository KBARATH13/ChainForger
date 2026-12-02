import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ActiveNetworksView from './ActiveNetworksView';
import { stopNetwork } from '../services/networkService';

vi.mock('../services/networkService', () => ({
  deleteNetwork: vi.fn(),
  restartNetwork: vi.fn(),
  stopNetwork: vi.fn()
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('network lifecycle confirmations', () => {
  it('uses the styled in-app confirmation instead of the browser dialog', async () => {
    stopNetwork.mockResolvedValue({ status: 'stopped' });
    render(
      <ActiveNetworksView
        networks={[{
          networkId: 'manual-test',
          createdAt: '2026-01-01T00:00:00Z',
          status: 'running',
          templateCategory: 'public',
          gatewayUrl: 'http://localhost:4000/api/gateway/manual-test',
          chainId: 31337,
          port: 8545
        }]}
        userRole="developer"
        userTier="tier2_owner"
        userPermissions={{ canRestartNetwork: true, canDeleteNetwork: true, canViewLogs: true }}
      />
    );

    fireEvent.click(screen.getByTitle('Stop network'));
    expect(screen.getByRole('dialog')).toHaveTextContent('Stop manual-test?');
    expect(stopNetwork).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Stop network' }));
    await waitFor(() => expect(stopNetwork).toHaveBeenCalledWith('manual-test'));
  });

  it('cancels without executing the lifecycle request', () => {
    render(
      <ActiveNetworksView
        networks={[{
          networkId: 'manual-test',
          createdAt: '2026-01-01T00:00:00Z',
          status: 'running',
          templateCategory: 'public'
        }]}
        userRole="developer"
        userTier="tier2_owner"
        userPermissions={{ canRestartNetwork: true }}
      />
    );

    fireEvent.click(screen.getByTitle('Stop network'));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(stopNetwork).not.toHaveBeenCalled();
  });
});
