import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import TeamModal from './TeamModal';
import {
  fetchTeamMembers,
  fetchUserProfile,
  revokeMemberAccess
} from '../../services/userService';

vi.mock('../../services/userService', () => ({
  fetchUserProfile: vi.fn(),
  fetchTeamMembers: vi.fn(),
  inviteTeamMember: vi.fn(),
  revokeMemberAccess: vi.fn(),
  restoreMemberAccess: vi.fn(),
  updateMemberPermissions: vi.fn()
}));

const member = {
  id: 'member-1',
  email: 'member@example.com',
  tier: 'tier3_member',
  role: 'developer',
  membershipStatus: 'active',
  permissions: {}
};

beforeEach(() => {
  fetchUserProfile.mockResolvedValue({
    id: 'owner-1',
    companyName: 'Test Workspace',
    workspaceType: 'company'
  });
  fetchTeamMembers.mockResolvedValue([member]);
  revokeMemberAccess.mockResolvedValue({ success: true });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('collaborator revocation', () => {
  it('uses the in-app confirmation dialog before revoking access', async () => {
    const browserConfirm = vi.spyOn(window, 'confirm');
    render(<TeamModal onClose={vi.fn()} userTier="tier2_owner" />);

    expect(await screen.findByRole('button', { name: /Deploy/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Stop/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Restart/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Delete/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Logs/ })).toBeInTheDocument();

    fireEvent.click(await screen.findByTitle('Instantly revoke access to virtual networks'));

    expect(screen.getByRole('dialog')).toHaveTextContent('Revoke access for member@example.com?');
    expect(revokeMemberAccess).not.toHaveBeenCalled();
    expect(browserConfirm).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Revoke access' }));

    await waitFor(() => expect(revokeMemberAccess).toHaveBeenCalledWith(member.id));
    expect(await screen.findByText('Access for member@example.com has been revoked.')).toBeInTheDocument();
  });
});
