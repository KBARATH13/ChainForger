import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import NetworkConfigView from './NetworkConfigView';
import { deployNetwork, fetchUserQuota } from '../services/networkService';

vi.mock('../services/networkService', () => ({
  deployNetwork: vi.fn(),
  fetchUserQuota: vi.fn()
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('network quick deployment defaults', () => {
  for (const [category, title, expected] of [
    ['public', 'Public network', {
      type: 'anvil', consensus: 'instant', port: 8545, chainId: 31338, blockTime: 2,
      nativeCurrency: expect.objectContaining({ name: 'ChainForger Ether', symbol: 'CFE', faucetInitialFunding: 10000 }),
      gasParameters: expect.objectContaining({ blockGasLimit: '30000000', baseFee: 1, zeroGasMode: false }),
      tokenSettings: expect.objectContaining({
        enabled: true, name: 'ChainForger Governance', symbol: 'CFG',
        decimals: 18, initialSupply: 1000000
      }),
      nftSettings: expect.objectContaining({
        enabled: true, name: 'Enterprise Proof-of-Asset', symbol: 'EPOA',
        policy: 'STRICT_UNIQUE', maxSupply: 1000
      })
    }],
    ['private', 'Private network', {
      type: 'docker', consensus: 'clique', port: 8550, chainId: 1337, blockTime: 1,
      nativeCurrency: expect.objectContaining({ name: 'ChainForger Ether', symbol: 'CFE', faucetInitialFunding: 10000 }),
      gasParameters: expect.objectContaining({ blockGasLimit: '30000000', baseFee: 0, zeroGasMode: true }),
      tokenSettings: { enabled: false },
      nftSettings: { enabled: false }
    }],
    ['consortium', 'Consortium starter', {
      type: 'docker', consensus: 'clique', port: 8552, chainId: 2026, blockTime: 3,
      nativeCurrency: expect.objectContaining({ name: 'ChainForger Ether', symbol: 'CFE', faucetInitialFunding: 10000 }),
      gasParameters: expect.objectContaining({ blockGasLimit: '30000000', baseFee: 0, zeroGasMode: true }),
      tokenSettings: { enabled: false },
      nftSettings: { enabled: false }
    }]
  ]) {
    it(`creates a ${title.toLowerCase()} with matching form defaults`, async () => {
      fetchUserQuota.mockResolvedValue(null);
      deployNetwork.mockResolvedValue({ networkId: `${category}-quick` });

      render(<NetworkConfigView userTier="tier2_owner" />);

      fireEvent.click(screen.getByRole('button', { name: new RegExp(title, 'i') }));
      fireEvent.change(screen.getByLabelText('What would you like to call your network?'), {
        target: { value: `${category} quick` }
      });
      fireEvent.click(screen.getByRole('button', { name: 'Deploy network' }));

      await waitFor(() => expect(deployNetwork).toHaveBeenCalledTimes(1));
      expect(deployNetwork).toHaveBeenCalledWith(expect.objectContaining({
        deploymentMethod: 'quick',
        templateCategory: category,
        ...expected,
        participantCount: 1,
        validatorSignerCount: 1
      }));
    });
  }

  it('sends the configured Private participant count as the signer count', async () => {
    fetchUserQuota.mockResolvedValue(null);
    deployNetwork.mockResolvedValue({ networkId: 'private-advanced' });

    render(<NetworkConfigView userTier="tier2_owner" />);

    fireEvent.click(screen.getByRole('button', { name: /Private network/i }));
    fireEvent.change(screen.getByLabelText('What would you like to call your network?'), {
      target: { value: 'private advanced' }
    });
    fireEvent.click(screen.getByText('Advanced settings'));
    expect(screen.getByText((content) => content.includes('"baseFeeGwei": 0'))).toBeInTheDocument();
    expect(screen.getByText((content) => content.includes('"minimumGasPriceWei": "1"'))).toBeInTheDocument();
    fireEvent.change(screen.getByDisplayValue('1'), {
      target: { value: '2' }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Deploy network' }));

    await waitFor(() => expect(deployNetwork).toHaveBeenCalledTimes(1));
    expect(deployNetwork).toHaveBeenCalledWith(expect.objectContaining({
      deploymentMethod: 'advanced',
      templateCategory: 'private',
      participantCount: 2,
      validatorSignerCount: 2
    }));
  });

  it('blocks another quick deployment across categories until the active one is stopped', async () => {
    fetchUserQuota.mockResolvedValue({
      used: { public: 1, private: 0, consortium: 0, total: 1 },
      limits: { public: 3, private: 3, consortium: 3, total: 9 },
      remaining: { public: 2, private: 3, consortium: 3, total: 8 },
      activeQuickDeployment: {
        networkId: 'public-quick',
        templateCategory: 'public'
      }
    });

    render(<NetworkConfigView userTier="tier2_owner" />);

    expect(await screen.findByText('Quick deployment already running')).toBeInTheDocument();
    const deployButton = screen.getByRole('button', {
      name: 'Stop the running quick deployment or open Advanced settings'
    });
    expect(deployButton).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: /Private network/i }));
    expect(screen.getByRole('button', {
      name: 'Stop the running quick deployment or open Advanced settings'
    })).toBeDisabled();
  });
});
