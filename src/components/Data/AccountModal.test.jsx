import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import AccountModal from './AccountModal';

vi.mock('ethers', () => ({
  ethers: {
    FetchRequest: class {
      setHeader() {}
    },
    JsonRpcProvider: class {
      async getBlockNumber() {
        return 0;
      }

      async send() {
        return ['0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266'];
      }

      async getBalance() {
        return 5000n * 10n ** 18n;
      }
    },
    formatEther: (balance) => (BigInt(balance) / (10n ** 18n)).toString()
  }
}));

describe('AccountModal native currency display', () => {
  const baseNetwork = {
    networkId: 'test-network',
    rpcUrl: 'http://localhost:8545',
    chainId: 31338,
    port: 8545
  };

  it('uses the configured native currency symbol', async () => {
    render(
      <AccountModal
        network={{ ...baseNetwork, nativeCurrency: { symbol: 'VPE' } }}
        onClose={() => {}}
      />
    );

    expect(await screen.findByText('5000.0000 VPE')).toBeInTheDocument();
  });

  it('falls back to ETH when no native currency symbol is configured', async () => {
    render(<AccountModal network={baseNetwork} onClose={() => {}} />);

    expect(await screen.findByText('5000.0000 ETH')).toBeInTheDocument();
  });
});
