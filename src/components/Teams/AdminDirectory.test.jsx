import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchTeamMembers, fetchUserProfile } from '../../services/userService';
import AdminDirectory from './AdminDirectory';

vi.mock('../../services/userService', () => ({
  fetchTeamMembers: vi.fn(),
  fetchUserProfile: vi.fn()
}));

describe('AdminDirectory', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fetchUserProfile.mockResolvedValue({
      email: 'admin@chainforger.test',
      companyName: 'ChainForger Platform',
      walletAddress: '0x1111111111111111111111111111111111111111',
      tier: 'tier1_admin'
    });
    fetchTeamMembers.mockResolvedValue([
      {
        id: 'owner-1',
        email: 'owner@oscorp.test',
        companyName: 'Oscorp',
        tier: 'tier2_owner',
        workspaceOwnerId: null
      },
      {
        id: 'member-1',
        email: 'member@oscorp.test',
        companyName: 'Oscorp',
        tier: 'tier3_member',
        workspaceOwnerId: 'owner-1',
        membershipStatus: 'active'
      }
    ]);
  });

  it('shows administrator details and expands company, owner, and member levels', async () => {
    render(<AdminDirectory onClose={vi.fn()} />);

    expect(await screen.findByText('admin@chainforger.test')).toBeInTheDocument();
    expect(screen.queryByText('owner@oscorp.test')).not.toBeInTheDocument();
    expect(screen.queryByText('member@oscorp.test')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Oscorp/ }));
    const ownerRow = await screen.findByRole('button', { name: /owner@oscorp\.test/ });
    expect(ownerRow).toBeInTheDocument();
    expect(screen.queryByText('member@oscorp.test')).not.toBeInTheDocument();

    fireEvent.click(ownerRow);
    expect(await screen.findByText('member@oscorp.test')).toBeInTheDocument();
    expect(screen.getByText('Read only')).toBeInTheDocument();
  });
});
