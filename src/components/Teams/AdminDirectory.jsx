import { useEffect, useMemo, useState } from 'react';
import {
  Building2,
  ChevronDown,
  ChevronRight,
  CircleUserRound,
  RefreshCw,
  ShieldCheck,
  Users,
  Wallet,
  X
} from 'lucide-react';
import { fetchTeamMembers, fetchUserProfile } from '../../services/userService';
import './TeamModal.css';
import './AdminDirectory.css';

const fetchDirectoryData = () => Promise.all([
  fetchUserProfile(),
  fetchTeamMembers()
]);

const groupDirectoryByCompany = (users) => {
  const companies = new Map();

  users.forEach((user) => {
    if (user.tier !== 'tier2_owner' && user.tier !== 'tier3_member') return;

    const name = user.companyName?.trim() || 'Company name unavailable';
    const key = name.toLocaleLowerCase();
    if (!companies.has(key)) {
      companies.set(key, { key, name, owners: [], members: [] });
    }

    const company = companies.get(key);
    if (user.tier === 'tier2_owner') company.owners.push(user);
    else company.members.push(user);
  });

  return [...companies.values()]
    .map((company) => {
      company.owners.sort((a, b) => a.email.localeCompare(b.email));
      company.members.sort((a, b) => a.email.localeCompare(b.email));

      const assignedMemberIds = new Set();
      company.owners = company.owners.map((owner) => {
        const ownerId = String(owner.id);
        const members = company.members.filter((member) => {
          const assignedOwnerId = member.workspaceOwnerId ? String(member.workspaceOwnerId) : null;
          const isAssigned = assignedOwnerId === ownerId ||
            (!assignedOwnerId && company.owners.length === 1);
          if (isAssigned) assignedMemberIds.add(String(member.id));
          return isAssigned;
        });
        return { ...owner, members };
      });

      return {
        ...company,
        unassignedMembers: company.members.filter(
          (member) => !assignedMemberIds.has(String(member.id))
        )
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
};

const shortWalletAddress = (address) =>
  address ? `${address.slice(0, 6)}...${address.slice(-4)}` : 'Wallet not linked';

export default function AdminDirectory({ onClose }) {
  const [profile, setProfile] = useState(null);
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);
  const [expandedCompanies, setExpandedCompanies] = useState(() => new Set());
  const [expandedOwners, setExpandedOwners] = useState(() => new Set());

  useEffect(() => {
    let active = true;

    fetchDirectoryData()
      .then(([adminProfile, teamMembers]) => {
        if (!active) return;
        setProfile(adminProfile);
        setUsers(teamMembers);
        setError('');
      })
      .catch((loadError) => {
        if (active) setError(loadError.message || 'Failed to load the organization directory.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [refreshKey]);

  const companies = useMemo(() => groupDirectoryByCompany(users), [users]);

  const toggleCompany = (companyKey) => {
    setExpandedCompanies((current) => {
      const next = new Set(current);
      if (next.has(companyKey)) next.delete(companyKey);
      else next.add(companyKey);
      return next;
    });
  };

  const toggleOwner = (ownerId) => {
    setExpandedOwners((current) => {
      const next = new Set(current);
      if (next.has(ownerId)) next.delete(ownerId);
      else next.add(ownerId);
      return next;
    });
  };

  const refreshDirectory = () => {
    setLoading(true);
    setError('');
    setRefreshKey((current) => current + 1);
  };

  return (
    <div className="team-modal-backdrop" onClick={onClose}>
      <section
        className="team-modal-container admin-directory-container"
        role="dialog"
        aria-modal="true"
        aria-labelledby="admin-directory-title"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="team-modal-header">
          <div className="team-modal-title-wrap">
            <div className="team-modal-icon-badge admin-directory-icon">
              <Building2 size={20} />
            </div>
            <div>
              <h2 id="admin-directory-title" className="team-modal-title">
                Organization Directory
              </h2>
              <p className="team-modal-subtitle">
                Read-only organization, owner, and member overview
              </p>
            </div>
          </div>
          <div className="admin-directory-header-actions">
            <button
              type="button"
              className="admin-directory-icon-btn"
              onClick={refreshDirectory}
              disabled={loading}
              aria-label="Refresh organization directory"
              title="Refresh directory"
            >
              <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="team-modal-close-btn"
              title="Close"
              aria-label="Close organization directory"
            >
              <X size={18} />
            </button>
          </div>
        </header>

        <div className="team-modal-body admin-directory-body">
          <section className="admin-directory-admin-card" aria-label="Signed-in administrator">
            <div className="admin-directory-admin-icon">
              <ShieldCheck size={22} />
            </div>
            <div className="admin-directory-admin-info">
              <span className="admin-directory-eyebrow">Signed-in platform administrator</span>
              <strong>{profile?.email || 'Administrator profile unavailable'}</strong>
              <span>{profile?.companyName || 'ChainForger Platform'}</span>
            </div>
            <div className="admin-directory-admin-meta">
              <span className="admin-directory-tier">Tier 1 · Admin</span>
              <span className="admin-directory-wallet">
                <Wallet size={13} />
                {shortWalletAddress(profile?.walletAddress)}
              </span>
              <span className="admin-directory-readonly">Read only</span>
            </div>
          </section>

          <div className="admin-directory-section-heading">
            <div>
              <h3>Organizations</h3>
              <p>Expand a company to review its owners and members.</p>
            </div>
            <span className="admin-directory-count">
              {companies.length} {companies.length === 1 ? 'company' : 'companies'}
            </span>
          </div>

          {error && (
            <div className="admin-directory-message admin-directory-error" role="alert">
              <span>{error}</span>
              <button type="button" onClick={refreshDirectory}>Retry</button>
            </div>
          )}

          {loading && users.length === 0 ? (
            <div className="admin-directory-message">
              <RefreshCw size={17} className="animate-spin" />
              Loading organization directory...
            </div>
          ) : !error && companies.length === 0 ? (
            <div className="admin-directory-empty">
              <Users size={24} />
              <strong>No organizations found</strong>
              <span>Workspace owners and members will appear here.</span>
            </div>
          ) : (
            <div className="admin-directory-tree">
              {companies.map((company) => {
                const isCompanyExpanded = expandedCompanies.has(company.key);
                const memberCount = company.members.length;

                return (
                  <section className="admin-directory-company" key={company.key}>
                    <button
                      type="button"
                      className="admin-directory-tree-row admin-directory-company-row"
                      onClick={() => toggleCompany(company.key)}
                      aria-expanded={isCompanyExpanded}
                    >
                      {isCompanyExpanded
                        ? <ChevronDown size={17} />
                        : <ChevronRight size={17} />}
                      <Building2 size={17} />
                      <strong>{company.name}</strong>
                      <span className="admin-directory-row-count">
                        {company.owners.length} {company.owners.length === 1 ? 'owner' : 'owners'}
                        {' · '}
                        {memberCount} {memberCount === 1 ? 'member' : 'members'}
                      </span>
                    </button>

                    {isCompanyExpanded && (
                      <div className="admin-directory-company-children">
                        {company.owners.map((owner) => {
                          const ownerId = String(owner.id);
                          const isOwnerExpanded = expandedOwners.has(ownerId);

                          return (
                            <section className="admin-directory-owner" key={ownerId}>
                              <button
                                type="button"
                                className="admin-directory-tree-row admin-directory-owner-row"
                                onClick={() => toggleOwner(ownerId)}
                                aria-expanded={isOwnerExpanded}
                              >
                                {isOwnerExpanded
                                  ? <ChevronDown size={16} />
                                  : <ChevronRight size={16} />}
                                <CircleUserRound size={17} />
                                <span className="admin-directory-user-name">
                                  {owner.email || shortWalletAddress(owner.walletAddress)}
                                </span>
                                <span className="admin-directory-tier admin-directory-tier-owner">
                                  Tier 2 · Owner
                                </span>
                                <span className="admin-directory-row-count">
                                  {owner.members.length} {owner.members.length === 1 ? 'member' : 'members'}
                                </span>
                              </button>

                              {isOwnerExpanded && (
                                <div className="admin-directory-member-list">
                                  {owner.members.length > 0 ? owner.members.map((member) => (
                                    <div className="admin-directory-member-row" key={String(member.id)}>
                                      <Users size={15} />
                                      <span className="admin-directory-user-name">
                                        {member.email || shortWalletAddress(member.walletAddress)}
                                      </span>
                                      <span className="admin-directory-wallet">
                                        {shortWalletAddress(member.walletAddress)}
                                      </span>
                                      <span className={`admin-directory-status ${member.membershipStatus === 'active' ? 'is-active' : 'is-inactive'}`}>
                                        {member.membershipStatus || 'active'}
                                      </span>
                                    </div>
                                  )) : (
                                    <p className="admin-directory-no-members">No Tier 3 members assigned.</p>
                                  )}
                                </div>
                              )}
                            </section>
                          );
                        })}

                        {company.owners.length === 0 && (
                          <p className="admin-directory-no-members">No Tier 2 owner found.</p>
                        )}

                        {company.unassignedMembers.length > 0 && (
                          <div className="admin-directory-unassigned">
                            <strong>Unassigned members</strong>
                            {company.unassignedMembers.map((member) => (
                              <div className="admin-directory-member-row" key={String(member.id)}>
                                <Users size={15} />
                                <span className="admin-directory-user-name">
                                  {member.email || shortWalletAddress(member.walletAddress)}
                                </span>
                                <span className="admin-directory-wallet">
                                  {shortWalletAddress(member.walletAddress)}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </section>
                );
              })}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
