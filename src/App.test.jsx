import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from './App';

const { fetchActiveNetworks } = vi.hoisted(() => ({
  fetchActiveNetworks: vi.fn()
}));

vi.mock('./services/networkService', () => ({
  fetchActiveNetworks
}));

vi.mock('./services/client', () => ({
  getAuthRole: () => 'developer',
  getAuthTier: () => 'tier2_owner',
  getAuthPermissions: () => ({}),
  getAuthToken: () => 'test-token',
  setAuthToken: vi.fn()
}));

vi.mock('./views/ActiveNetworksView', () => ({
  default: ({ onRefresh }) => (
    <button onClick={() => void onRefresh()}>Refresh networks</button>
  )
}));

vi.mock('./views/LandingPage', () => ({ default: () => null }));
vi.mock('./views/AuthView', () => ({ default: () => null }));
vi.mock('./components/Navbar', () => ({ default: () => null }));
vi.mock('./views/NetworkConfigView', () => ({ default: () => null }));
vi.mock('./components/Teams/TeamModal', () => ({ default: () => null }));
vi.mock('./components/Teams/AdminDirectory', () => ({ default: () => null }));

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe('active network refreshes', () => {
  it('queues refreshes requested while a network load is in flight', async () => {
    vi.useFakeTimers();
    localStorage.setItem('cfg_current_page', 'dashboard');
    let resolveFirstLoad;
    fetchActiveNetworks
      .mockImplementationOnce(() => new Promise((resolve) => {
        resolveFirstLoad = resolve;
      }))
      .mockResolvedValueOnce([]);

    render(<App />);

    await act(async () => {
      vi.advanceTimersByTime(0);
    });
    expect(fetchActiveNetworks).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Refresh networks' }));
    expect(fetchActiveNetworks).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveFirstLoad([]);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(fetchActiveNetworks).toHaveBeenCalledTimes(2);
  });
});
