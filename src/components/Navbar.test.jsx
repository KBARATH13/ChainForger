import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Navbar from './Navbar';

afterEach(cleanup);

describe('Navbar tier-specific navigation', () => {
  it('shows Network Explorer and Organization Directory to Tier 1 admins', () => {
    const setActiveTab = vi.fn();
    const onOpenTeam = vi.fn();
    const onOpenDirectory = vi.fn();

    render(
      <Navbar
        activeTab="active"
        setActiveTab={setActiveTab}
        userRole="admin"
        userTier="tier1_admin"
        onOpenTeam={onOpenTeam}
        onOpenDirectory={onOpenDirectory}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /Network Explorer/ }));
    expect(setActiveTab).toHaveBeenCalledWith('active');
    fireEvent.click(screen.getByRole('button', { name: 'Organization Directory' }));
    expect(onOpenDirectory).toHaveBeenCalledOnce();
    expect(screen.queryByRole('button', { name: 'Team' })).not.toBeInTheDocument();
    expect(onOpenTeam).not.toHaveBeenCalled();
  });

  it('keeps Team navigation for workspace users', () => {
    render(
      <Navbar
        activeTab="active"
        setActiveTab={vi.fn()}
        userRole="developer"
        userTier="tier2_owner"
        onOpenTeam={vi.fn()}
      />
    );

    expect(screen.getByRole('button', { name: 'Team' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Active Networks/ })).toBeInTheDocument();
  });
});
