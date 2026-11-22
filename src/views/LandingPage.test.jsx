import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchTeamMembers, fetchUserProfile } from '../services/userService';
import LandingPage from './LandingPage';

vi.mock('../services/userService', () => ({
  fetchTeamMembers: vi.fn(),
  fetchUserProfile: vi.fn()
}));

describe('admin landing page directory access', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fetchUserProfile.mockResolvedValue({
      email: 'admin@chainforger.test',
      companyName: 'ChainForger Platform',
      tier: 'tier1_admin'
    });
    fetchTeamMembers.mockResolvedValue([]);
  });

  it('opens the Organization Directory from the admin landing page navbar', async () => {
    render(
      <LandingPage
        isLoggedIn
        userRole="admin"
        activeCount={2}
        onGoToApp={vi.fn()}
        onSelectTab={vi.fn()}
        onLogout={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Organization Directory' }));
    expect(await screen.findByRole('dialog', { name: 'Organization Directory' })).toBeInTheDocument();
    expect(await screen.findByText('admin@chainforger.test')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Close organization directory' }));
    expect(screen.queryByRole('dialog', { name: 'Organization Directory' })).not.toBeInTheDocument();
  });
});
