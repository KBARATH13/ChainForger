import { Layers, PlusCircle, Activity, Home, LogOut, Users, Lock, Shield, Network, UserCircle } from 'lucide-react';
import './Navbar.css';

export default function Navbar({
  activeTab,
  setActiveTab,
  activeCount = 0,
  userRole,
  userTier,
  userPermissions,
  onHome,
  onOpenTeam,
  onOpenDirectory,
  onLogout,
  deploymentInProgress = false,
  showHomeButton = true
}) {
  const canDeploy = userTier !== 'tier3_member' || userPermissions?.canCreateNetwork !== false;
  const isPlatformAdmin = userRole === 'admin' || userTier === 'tier1_admin';

  const renderTierBadge = () => {
    if (!userTier) return null;
    if (userTier === 'tier1_admin') {
      return (
        <span className="navbar-tier-badge tier-badge-admin" title="Global Platform Admin & Auditor">
          <Shield size={12} />
          <span>Tier 1 · Admin</span>
        </span>
      );
    }
    if (userTier === 'tier2_owner') {
      return (
        <span className="navbar-tier-badge tier-badge-owner" title="Workspace Owner & Access Administrator">
          <Shield size={12} />
          <span>Tier 2 · Owner</span>
        </span>
      );
    }
    return (
      <span className="navbar-tier-badge tier-badge-member" title="Workspace Member / Collaborator">
        <Users size={12} />
        <span>Tier 3 · Member</span>
      </span>
    );
  };

  return (
    <header className="navbar-header">
      <div className="navbar-container">
        {/* Brand */}
        <div className="navbar-brand-wrapper">
          <div className="navbar-icon-badge">
            <Layers size={20} />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="navbar-title">
                ChainForger
                <span className="navbar-sub-badge">
                  BaaS Sandbox
                </span>
              </h1>
              {renderTierBadge()}
            </div>
            <p className="navbar-desc">
              Local Blockchain Control Plane & Multi-Network Orchestrator
            </p>
          </div>
        </div>

        {/* Navigation Tabs */}
        <nav className="navbar-nav">
          {/* Main Primary View Switcher */}
          <div className="nav-group-primary">
            <button
              className={`nav-btn nav-btn-tab ${activeTab === 'active' ? 'nav-btn-active' : ''}`}
              onClick={() => {
                if (!deploymentInProgress) setActiveTab('active');
              }}
              title={deploymentInProgress ? 'Wait for the current network deployment to finish' : (isPlatformAdmin ? 'Inspect network accounts and logs across organizations' : 'View your active networks')}
              disabled={deploymentInProgress}
            >
              {isPlatformAdmin ? <Network size={16} /> : <Activity size={16} />}
              <span>{isPlatformAdmin ? 'Network Explorer' : 'Active Networks'}</span>
              {activeCount > 0 && (
                <span className="nav-count-badge">
                  {activeCount}
                </span>
              )}
            </button>

            {userRole !== 'admin' && (
              <button
                className={`nav-btn nav-btn-tab ${activeTab === 'deploy' ? 'nav-btn-active' : ''} ${!canDeploy ? 'nav-btn-disabled' : ''}`}
                onClick={() => {
                  if (canDeploy && !deploymentInProgress) setActiveTab('deploy');
                }}
                title={!canDeploy ? 'Network deployment is restricted for your Tier 3 account' : 'Deploy new sandbox network'}
                disabled={!canDeploy || deploymentInProgress}
              >
                {canDeploy ? <PlusCircle size={16} /> : <Lock size={16} className="text-[#f87171]" />}
                <span>Deploy Network</span>
              </button>
            )}

            {isPlatformAdmin && onOpenDirectory && (
              <button
                className="nav-btn nav-btn-tab nav-btn-team"
                onClick={onOpenDirectory}
                title="Browse the read-only organization and account directory"
              >
                <Users size={16} />
                <span>Organization Directory</span>
              </button>
            )}

            {onOpenTeam && !isPlatformAdmin && (
              <button
                className="nav-btn nav-btn-tab nav-btn-team"
                onClick={onOpenTeam}
                title="Manage workspace collaborators & permissions"
              >
                <Users size={16} />
                <span>Team</span>
              </button>
            )}

            <button
              className={`nav-btn nav-btn-tab ${activeTab === 'profile' ? 'nav-btn-active' : ''}`}
              onClick={() => {
                if (!deploymentInProgress) setActiveTab('profile');
              }}
              title="View your profile, permissions, and wallet connection"
              disabled={deploymentInProgress}
            >
              <UserCircle size={16} />
              <span>Profile</span>
            </button>
          </div>

          <div className="nav-divider" />

          {/* Utility / Navigation Group */}
          <div className="nav-group-secondary">
            {showHomeButton && (
              <button className="nav-btn nav-btn-utility" onClick={onHome} title="Return to Landing Page">
                <Home size={15} />
                <span>Home</span>
              </button>
            )}

            {onLogout && (
              <button
                className="nav-btn nav-btn-utility nav-btn-logout"
                onClick={onLogout}
                title="Sign out from session"
              >
                <LogOut size={15} />
                <span>Sign out</span>
              </button>
            )}
          </div>
        </nav>
      </div>
    </header>
  );
}
