import { useState, useEffect, useCallback } from 'react';
import { Users, X, User, Briefcase, UserPlus } from 'lucide-react';
import ConfirmDialog from '../ConfirmDialog';
import NotificationBanner from '../NotificationBanner';
import InviteForm from './InviteForm';
import MemberTable from './MemberTable';
import {
  fetchUserProfile,
  fetchTeamMembers,
  inviteTeamMember,
  revokeMemberAccess,
  restoreMemberAccess,
  updateMemberPermissions
} from '../../services/userService';
import './TeamModal.css';

export default function TeamModal({ onClose, userTier }) {
  const [loading, setLoading] = useState(true);
  const [profile, setProfile] = useState(null);
  const [team, setTeam] = useState([]);
  const [error, setError] = useState(null);
  const [successMsg, setSuccessMsg] = useState(null);

  // Invite Form State
  const [showInviteForm, setShowInviteForm] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteWallet, setInviteWallet] = useState('');
  const [inviteRole, setInviteRole] = useState('developer');
  const [invitePermissions, setInvitePermissions] = useState({
    canCreateNetwork: false,
    canDeleteNetwork: false,
    canStopNetwork: true,
    canRestartNetwork: true,
    canViewLogs: true
  });
  const [inviteLoading, setInviteLoading] = useState(false);
  const [invitedCredentials, setInvitedCredentials] = useState(null);
  const [inviteCodeCopied, setInviteCodeCopied] = useState(false);

  // Busy action state for row-level operations
  const [busyMemberId, setBusyMemberId] = useState(null);
  const [pendingRevoke, setPendingRevoke] = useState(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [userProfile, teamMembers] = await Promise.all([
        fetchUserProfile().catch(() => null),
        fetchTeamMembers().catch(() => [])
      ]);
      setProfile(userProfile);
      setTeam(teamMembers || []);
    } catch (err) {
      setError(err.message || 'Failed to load team data.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timeout = setTimeout(loadData, 0);
    return () => clearTimeout(timeout);
  }, [loadData]);

  const isOwner = userTier === 'tier2_owner';
  const isIndividualWorkspace = profile?.workspaceType === 'individual';

  const handleInviteSubmit = async (e) => {
    e.preventDefault();
    if (!inviteEmail.trim() && !inviteWallet.trim()) {
      setError('Please provide either an email address or an Ethereum wallet address for the collaborator.');
      return;
    }

    setInviteLoading(true);
    setError(null);
    try {
      const result = await inviteTeamMember({
        email: inviteEmail.trim() || undefined,
        walletAddress: inviteWallet.trim() || undefined,
        role: inviteRole,
        permissions: invitePermissions
      });
      const inviteTarget = inviteWallet.trim()
        ? `wallet (${inviteWallet.trim().slice(0, 8)}...)`
        : inviteEmail.trim();
      setSuccessMsg(`Successfully invited ${inviteTarget} to this workspace.`);
      if (result?.activationCode) {
        setInvitedCredentials({
          email: result.email,
          activationCode: result.activationCode
        });
      }
      setInviteEmail('');
      setInviteWallet('');
      setShowInviteForm(false);
      await loadData();
    } catch (err) {
      setError(err.message || 'Failed to send workspace invitation.');
    } finally {
      setInviteLoading(false);
    }
  };

  const handleRevoke = (member) => {
    setPendingRevoke(member);
  };

  const confirmRevoke = async () => {
    const member = pendingRevoke;
    if (!member) return;

    const name = member.email || member.walletAddress;
    setBusyMemberId(member.id);
    setError(null);
    try {
      await revokeMemberAccess(member.id);
      setSuccessMsg(`Access for ${name} has been revoked.`);
      await loadData();
    } catch (err) {
      setError(err.message || 'Failed to revoke access.');
    } finally {
      setBusyMemberId(null);
      setPendingRevoke(null);
    }
  };

  const handleRestore = async (member) => {
    const name = member.email || member.walletAddress;
    setBusyMemberId(member.id);
    setError(null);
    try {
      await restoreMemberAccess(member.id);
      setSuccessMsg(`Access for ${name} has been restored.`);
      await loadData();
    } catch (err) {
      setError(err.message || 'Failed to restore access.');
    } finally {
      setBusyMemberId(null);
    }
  };

  const handleTogglePermission = async (member, permKey) => {
    if (!isOwner || member.tier !== 'tier3_member') return;

    setBusyMemberId(member.id);
    setError(null);
    try {
      const currentVal = member.permissions?.[permKey] || false;
      const updatedPermissions = {
        ...member.permissions,
        [permKey]: !currentVal
      };
      await updateMemberPermissions(member.id, updatedPermissions);
      await loadData();
    } catch (err) {
      setError(err.message || 'Failed to update member permissions.');
    } finally {
      setBusyMemberId(null);
    }
  };

  return (
    <div className="team-modal-backdrop" onClick={onClose}>
      <div className="team-modal-container" onClick={(e) => e.stopPropagation()}>
        {/* Modal Header */}
        <div className="team-modal-header">
          <div className="team-modal-title-wrap">
            <div className="team-modal-icon-badge">
              <Users size={20} />
            </div>
            <div>
              <h3 className="team-modal-title">Workspace Collaborators &amp; Access Control</h3>
              <p className="team-modal-subtitle">
                3-Tier Hierarchical Access Control, Granular Delegations, and Instant Revocation
              </p>
            </div>
          </div>
          <button onClick={onClose} className="team-modal-close-btn" title="Close">
            <X size={18} />
          </button>
        </div>

        {/* Modal Body */}
        <div className="team-modal-body">
          {/* Notifications */}
          {error && (
            <NotificationBanner
              type="error"
              title="Workspace Action Failed"
              message={error}
              onClose={() => setError(null)}
            />
          )}

          {successMsg && (
            <NotificationBanner
              type="success"
              title="Workspace Updated"
              message={successMsg}
              onClose={() => setSuccessMsg(null)}
            />
          )}

          {invitedCredentials && (
            <NotificationBanner
              type="warning"
              title="Temporary Invitee Credentials"
              message={
                <div>
                  <p className="mb-1">
                    Share this one-time activation code with <strong>{invitedCredentials.email}</strong>:
                  </p>
                  <p className="font-mono font-bold text-xs bg-[#080d18] p-2 rounded border border-[#25384a]">
                    Invitation Activation Code: <span className="text-[#42e6b5]">{invitedCredentials.activationCode}</span>
                  </p>
                </div>
              }
              onClose={() => setInvitedCredentials(null)}
            />
          )}

          {/* Workspace Summary Bar */}
          <div className="team-workspace-summary">
            <div className="team-workspace-info">
              <span className="team-workspace-type-badge">
                {isIndividualWorkspace ? <User size={12} /> : <Briefcase size={12} />}
                {isIndividualWorkspace ? 'Individual Developer Workspace' : 'Enterprise Company Workspace'}
              </span>
              <span className="team-workspace-name">
                {profile?.companyName || 'ChainForger Workspace'}
              </span>
              {(profile?.inviteCode || team?.inviteCode) && (
                <div className="flex items-center gap-2 mt-1">
                  <span className="text-[11px] text-[#8fa5b8]">Workspace Invite Code:</span>
                  <code className="text-xs font-bold text-[#42e6b5] bg-[#080d18] px-2 py-0.5 rounded border border-[#25384a]">
                    {profile?.inviteCode || team?.inviteCode}
                  </code>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(profile?.inviteCode || team?.inviteCode);
                      setInviteCodeCopied(true);
                      setTimeout(() => setInviteCodeCopied(false), 2000);
                    }}
                    className="text-xs text-[#8fa5b8] hover:text-[#42e6b5] underline"
                  >
                    {inviteCodeCopied ? 'Copied!' : 'Copy Code'}
                  </button>
                </div>
              )}
            </div>

            {isOwner && (
              <button
                type="button"
                className="team-invite-btn-primary"
                onClick={() => setShowInviteForm(!showInviteForm)}
              >
                <UserPlus size={16} />
                <span>
                  {showInviteForm
                    ? 'Cancel Invitation'
                    : isIndividualWorkspace
                    ? 'Invite Friend / Co-Dev'
                    : 'Invite Employee'}
                </span>
              </button>
            )}
          </div>

          {/* Invite Form Drawer */}
          {showInviteForm && (
            <InviteForm
              inviteEmail={inviteEmail}
              setInviteEmail={setInviteEmail}
              inviteWallet={inviteWallet}
              setInviteWallet={setInviteWallet}
              inviteRole={inviteRole}
              setInviteRole={setInviteRole}
              invitePermissions={invitePermissions}
              setInvitePermissions={setInvitePermissions}
              handleInviteSubmit={handleInviteSubmit}
              inviteLoading={inviteLoading}
              onCancel={() => setShowInviteForm(false)}
              isIndividualWorkspace={isIndividualWorkspace}
            />
          )}

          {/* Member Roster & Permissions Table */}
          <MemberTable
            team={team}
            loading={loading}
            loadData={loadData}
            profile={profile}
            isOwner={isOwner}
            isIndividualWorkspace={isIndividualWorkspace}
            handleTogglePermission={handleTogglePermission}
            handleRevoke={handleRevoke}
            handleRestore={handleRestore}
            busyMemberId={busyMemberId}
          />
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(pendingRevoke)}
        title={`Revoke access for ${pendingRevoke?.email || pendingRevoke?.walletAddress || 'collaborator'}?`}
        message="They will immediately lose access to this workspace and all its virtual networks."
        confirmLabel="Revoke access"
        danger
        busy={Boolean(busyMemberId)}
        onCancel={() => {
          if (!busyMemberId) setPendingRevoke(null);
        }}
        onConfirm={confirmRevoke}
      />
    </div>
  );
}
