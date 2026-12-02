import { RefreshCw, UserPlus, ShieldAlert } from 'lucide-react';

export default function InviteForm({
  inviteEmail,
  setInviteEmail,
  inviteWallet,
  setInviteWallet,
  inviteRole,
  setInviteRole,
  invitePermissions,
  setInvitePermissions,
  handleInviteSubmit,
  inviteLoading,
  onCancel,
  isIndividualWorkspace,
}) {
  const handleRoleChange = (e) => {
    const newRole = e.target.value;
    setInviteRole(newRole);
    if (newRole === 'auditor') {
      // Auditors cannot have deployment/delete rights
      setInvitePermissions((prev) => ({
        ...prev,
        canCreateNetwork: false,
        canDeleteNetwork: false,
        canStopNetwork: true,
        canRestartNetwork: true,
        canViewLogs: true,
      }));
    }
  };

  return (
    <form onSubmit={handleInviteSubmit} className="team-invite-form-box">
      <h4 className="team-invite-form-title">
        <UserPlus size={16} />
        {isIndividualWorkspace ? 'Invite Friend or Hackathon Teammate' : 'Invite Organization Member'}
      </h4>

      <div className="team-form-grid">
        <div className="team-field-group">
          <label className="team-field-label">Member Email (Web2)</label>
          <input
            type="email"
            className="team-field-input"
            placeholder="teammate@example.com (or leave blank if wallet)"
            value={inviteEmail}
            onChange={(e) => setInviteEmail(e.target.value)}
          />
        </div>
        <div className="team-field-group">
          <label className="team-field-label">Ethereum Wallet Address (Web3)</label>
          <input
            type="text"
            className="team-field-input"
            placeholder="0x... (teammate's MetaMask address)"
            value={inviteWallet}
            onChange={(e) => setInviteWallet(e.target.value)}
            maxLength={42}
          />
        </div>
      </div>

      <div className="team-field-group mt-3">
        <label className="team-field-label">Assigned Role</label>
        <select
          className="team-field-select"
          value={inviteRole}
          onChange={handleRoleChange}
        >
          <option value="developer">Developer (Full RPC, Contract Deploy &amp; Testing)</option>
          <option value="auditor">Auditor (Telemetry, Inspection &amp; Monitoring Only)</option>
        </select>
        <span className="text-[11px] text-[#8fa5b8] mt-1">
          💡 <strong>Cross-Auth Supported:</strong> Teammates invited with a wallet address can sign in directly via MetaMask / SIWE without needing a password, even if your account was created with email.
        </span>
      </div>

      {/* Permission checkboxes */}
      <div className="team-permissions-config">
        <div className="flex items-center justify-between mb-2">
          <span className="team-permissions-label !mb-0">Tier 3 Delegated Capabilities:</span>
          {inviteRole === 'auditor' && (
            <span className="text-[11px] text-[#f87171] font-semibold flex items-center gap-1">
              <ShieldAlert size={12} />
              Auditors cannot be granted network creation or deletion rights
            </span>
          )}
        </div>
        <div className="team-checkboxes-row">
          <label
            className={`team-checkbox-item ${inviteRole === 'auditor' ? 'opacity-40 cursor-not-allowed' : ''}`}
            title={inviteRole === 'auditor' ? 'Auditor role is restricted from network deployment' : 'Allow developer to deploy new networks'}
          >
            <input
              type="checkbox"
              disabled={inviteRole === 'auditor'}
              checked={inviteRole === 'auditor' ? false : invitePermissions.canCreateNetwork}
              onChange={(e) =>
                setInvitePermissions((prev) => ({
                  ...prev,
                  canCreateNetwork: e.target.checked,
                }))
              }
            />
            <span>Allow Network Deployment</span>
          </label>

          <label
            className={`team-checkbox-item ${inviteRole === 'auditor' ? 'opacity-40 cursor-not-allowed' : ''}`}
            title={inviteRole === 'auditor' ? 'Auditor role is restricted from network deletion' : 'Allow developer to delete networks'}
          >
            <input
              type="checkbox"
              disabled={inviteRole === 'auditor'}
              checked={inviteRole === 'auditor' ? false : invitePermissions.canDeleteNetwork}
              onChange={(e) =>
                setInvitePermissions((prev) => ({
                  ...prev,
                  canDeleteNetwork: e.target.checked,
                }))
              }
            />
            <span>Allow Network Deletion</span>
          </label>

          <label className="team-checkbox-item">
            <input
              type="checkbox"
              checked={invitePermissions.canStopNetwork}
              onChange={(e) =>
                setInvitePermissions((prev) => ({
                  ...prev,
                  canStopNetwork: e.target.checked,
                }))
              }
            />
            <span>Allow Stop</span>
          </label>

          <label className="team-checkbox-item">
            <input
              type="checkbox"
              checked={invitePermissions.canRestartNetwork}
              onChange={(e) =>
                setInvitePermissions((prev) => ({
                  ...prev,
                  canRestartNetwork: e.target.checked,
                }))
              }
            />
            <span>Allow Restart</span>
          </label>

          <label className="team-checkbox-item">
            <input
              type="checkbox"
              checked={invitePermissions.canViewLogs}
              onChange={(e) =>
                setInvitePermissions((prev) => ({
                  ...prev,
                  canViewLogs: e.target.checked,
                }))
              }
            />
            <span>View Stream Logs</span>
          </label>
        </div>
      </div>

      <div className="team-form-actions">
        <button type="button" className="team-btn-cancel" onClick={onCancel}>Cancel</button>
        <button type="submit" disabled={inviteLoading} className="team-btn-submit">
          {inviteLoading ? <RefreshCw size={14} className="animate-spin" /> : <UserPlus size={14} />}
          <span>Issue Invitation</span>
        </button>
      </div>
    </form>
  );
}
