import { RefreshCw, Users, Ban, CheckCircle, ShieldCheck } from 'lucide-react';

export default function MemberTable({
  team,
  loading,
  loadData,
  profile,
  isOwner,
  isIndividualWorkspace,
  handleTogglePermission,
  handleRevoke,
  handleRestore,
  busyMemberId,
}) {
  const formatTierLabel = (tier, isIndividual) => {
    if (tier === 'tier1_admin') return 'Tier 1 · Admin';
    if (tier === 'tier2_owner') return isIndividual ? 'Tier 2 · Indie Lead' : 'Tier 2 · Org Owner';
    return isIndividual ? 'Tier 3 · Peer Dev' : 'Tier 3 · Member';
  };

  return (
    <div>
      {/* Collaborator List */}
      <div>
        <div className="flex items-center justify-between mb-2">
          <span className="text-xs uppercase text-[#8fa5b8] font-bold tracking-wider">
            Active Workspace Members ({team.length})
          </span>
          <button
            type="button"
            onClick={loadData}
            disabled={loading}
            className="text-xs text-[#42e6b5] hover:underline flex items-center gap-1"
          >
            <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />
            <span>Sync Roster</span>
          </button>
        </div>

        {loading ? (
          <div className="team-empty-state">
            <RefreshCw size={24} className="animate-spin mx-auto mb-2 text-[#42e6b5]" />
            <p>Querying workspace members &amp; permissions...</p>
          </div>
        ) : team.length === 0 ? (
          <div className="team-empty-state">
            <Users size={32} className="mx-auto mb-2 opacity-50" />
            <p>No collaborators in this workspace yet. Invite teammates to share access.</p>
          </div>
        ) : (
          <div className="team-table-wrapper">
            <table className="team-table">
              <thead>
                <tr>
                  <th>Collaborator</th>
                  <th>Access Tier</th>
                  <th>Status</th>
                  <th>Delegated Permissions</th>
                  {isOwner && <th className="text-right">Actions</th>}
                </tr>
              </thead>
              <tbody>
                {team.map((member) => {
                  const isMemberRevoked = member.membershipStatus === 'revoked';
                  const isSelf = profile?.id === member.id;
                  const isTier3 = member.tier === 'tier3_member';
                  const isBusy = busyMemberId === member.id;
                  const tierClass =
                    member.tier === 'tier1_admin'
                      ? 'tier-tag-1'
                      : member.tier === 'tier2_owner'
                      ? 'tier-tag-2'
                      : 'tier-tag-3';
                  return (
                    <tr key={member.id}>
                      <td>
                        <div className="team-user-cell">
                          <span className="team-user-email">
                            {member.email} {isSelf && '(You)'}
                          </span>
                          {member.walletAddress && (
                            <span className="team-user-wallet">
                              {member.walletAddress.slice(0, 8)}...{member.walletAddress.slice(-6)}
                            </span>
                          )}
                        </div>
                      </td>
                      <td>
                        <span className={`tier-tag ${tierClass}`}> {formatTierLabel(member.tier, isIndividualWorkspace)} </span>
                      </td>
                      <td>
                        <span className={`status-badge ${isMemberRevoked ? 'status-badge-revoked' : 'status-badge-active'}`}> 
                          {isMemberRevoked ? <Ban size={10} /> : <CheckCircle size={10} />}
                          <span>{member.membershipStatus || 'active'}</span>
                        </span>
                      </td>
                      <td>
                        <div className="team-perms-pills">
                          <button
                            type="button"
                            disabled={!isOwner || !isTier3 || isBusy || isMemberRevoked || member.role === 'auditor'}
                            onClick={() => handleTogglePermission(member, 'canCreateNetwork')}
                            className={`perm-pill ${member.permissions?.canCreateNetwork ? 'perm-pill-active' : ''}`}
                            title={member.role === 'auditor' ? 'Auditor role cannot deploy networks' : isTier3 && isOwner ? 'Click to toggle network creation permission' : 'Creation delegation'}
                          >
                            {member.permissions?.canCreateNetwork ? '✓ Deploy' : '✗ Deploy'}
                          </button>
                          <button
                            type="button"
                            disabled={!isOwner || !isTier3 || isBusy || isMemberRevoked || member.role === 'auditor'}
                            onClick={() => handleTogglePermission(member, 'canDeleteNetwork')}
                            className={`perm-pill ${member.permissions?.canDeleteNetwork ? 'perm-pill-active' : ''}`}
                            title={member.role === 'auditor' ? 'Auditor role cannot delete networks' : isTier3 && isOwner ? 'Click to toggle network delete permission' : 'Delete delegation'}
                          >
                            {member.permissions?.canDeleteNetwork ? '✓ Delete' : '✗ Delete'}
                          </button>
                          <button
                            type="button"
                            disabled={!isOwner || !isTier3 || isBusy || isMemberRevoked}
                            onClick={() => handleTogglePermission(member, 'canStopNetwork')}
                            className={`perm-pill ${member.permissions?.canStopNetwork ? 'perm-pill-active' : ''}`}
                            title="Stop capability"
                          >
                            {member.permissions?.canStopNetwork ? '✓ Stop' : '✗ Stop'}
                          </button>
                          <button
                            type="button"
                            disabled={!isOwner || !isTier3 || isBusy || isMemberRevoked}
                            onClick={() => handleTogglePermission(member, 'canRestartNetwork')}
                            className={`perm-pill ${member.permissions?.canRestartNetwork ? 'perm-pill-active' : ''}`}
                            title="Restart capability"
                          >
                            {member.permissions?.canRestartNetwork ? '✓ Restart' : '✗ Restart'}
                          </button>
                          <button
                            type="button"
                            disabled={!isOwner || !isTier3 || isBusy || isMemberRevoked}
                            onClick={() => handleTogglePermission(member, 'canViewLogs')}
                            className={`perm-pill ${member.permissions?.canViewLogs ? 'perm-pill-active' : ''}`}
                            title="Logs capability"
                          >
                            {member.permissions?.canViewLogs ? '✓ Logs' : '✗ Logs'}
                          </button>
                        </div>
                      </td>
                      {isOwner && (
                        <td className="text-right">
                          {isTier3 && !isSelf && (
                            <div className="team-row-actions justify-end">
                              {isMemberRevoked ? (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleRestore(member)}
                                  className="team-action-btn team-btn-restore"
                                  title="Restore access for collaborator"
                                >
                                  {isBusy ? <RefreshCw size={12} className="animate-spin" /> : <ShieldCheck size={12} />}
                                  <span>Restore</span>
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleRevoke(member)}
                                  className="team-action-btn team-btn-revoke"
                                  title="Instantly revoke access to virtual networks"
                                >
                                  {isBusy ? <RefreshCw size={12} className="animate-spin" /> : <Ban size={12} />}
                                  <span>Revoke</span>
                                </button>
                              )}
                            </div>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
