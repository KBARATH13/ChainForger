import { ShieldCheck, Globe, Lock, Network } from 'lucide-react';
import NotificationBanner from '../NotificationBanner';

const NETWORK_OPTIONS = [
  {
    id: 'public',
    title: 'Public network',
    description: 'A quick network on this machine for learning, testing, and prototypes.',
    requirement: 'Runs with Anvil'
  },
  {
    id: 'private',
    title: 'Private network',
    description: 'A dedicated network for an organization or internal application.',
    requirement: 'Requires Docker'
  },
  {
    id: 'consortium',
    title: 'Consortium starter',
    description: 'A starter for multi-organization setups with a configurable Clique signer set.',
    requirement: 'Requires Docker'
  }
];

export default function NetworkQuotaBar({
  quota,
  activeTemplate,
  onSelectTemplate,
  isPermissionBlocked,
  isTotalFull,
  isCategoryFull,
  activeQuickDeployment,
  isQuickDeploymentBlocked
}) {
  return (
    <>
      {/* Account Network Quota Bar */}
      {quota && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 mb-3 rounded-lg bg-[#0c121e] border border-[#1e293b] text-xs">
          <div className="flex items-center gap-2">
            <ShieldCheck size={14} className="text-[#39ff14]" />
            <span className="text-slate-400">Account Network Quota:</span>
            <span className="font-semibold text-slate-200">
              {quota.used.total} / {quota.limits.total} Total
            </span>
          </div>
          <div className="flex items-center gap-3">
            <span className={quota.used.public >= quota.limits.public ? 'text-[#f87171] font-semibold' : 'text-slate-300'}>
              Public: <strong>{quota.used.public}/{quota.limits.public}</strong>
            </span>
            <span className="text-slate-600">|</span>
            <span className={quota.used.private >= quota.limits.private ? 'text-[#f87171] font-semibold' : 'text-slate-300'}>
              Private: <strong>{quota.used.private}/{quota.limits.private}</strong>
            </span>
            <span className="text-slate-600">|</span>
            <span className={quota.used.consortium >= quota.limits.consortium ? 'text-[#f87171] font-semibold' : 'text-slate-300'}>
              Consortium: <strong>{quota.used.consortium}/{quota.limits.consortium}</strong>
            </span>
          </div>
        </div>
      )}

      {/* Network Type Selector Tabs */}
      <div className="archetype-tabs-container">
        {NETWORK_OPTIONS.map((option, index) => {
          const Icon = option.id === 'public' ? Globe : option.id === 'private' ? Lock : Network;
          return (
            <button
              key={option.id}
              type="button"
              onClick={() => onSelectTemplate(option.id)}
              className={`archetype-tab-btn ${activeTemplate === option.id ? 'archetype-tab-active' : ''}`}
              aria-pressed={activeTemplate === option.id}
            >
              <Icon size={20} />
              <span className="network-option-content">
                <strong>{option.title}</strong>
                <span>{option.description}</span>
                <small>{option.requirement}{index === 0 ? ' · Recommended to get started' : ''}</small>
              </span>
            </button>
          );
        })}
      </div>

      {/* Quota Limit & Permission Notification Banners */}
      {isQuickDeploymentBlocked && (
        <NotificationBanner
          type="warning"
          title="Quick deployment already running"
          message={
            <span>
              Quick deployment <strong>{activeQuickDeployment.networkId}</strong> ({activeQuickDeployment.templateCategory}) is already running.
              Stop that network before starting another quick public, private, or consortium network.
              Open <strong>Advanced settings</strong> only when you want to create a customized network.
            </span>
          }
        />
      )}

      {isPermissionBlocked && (
        <NotificationBanner
          type="danger"
          title="Network Deployment Restricted (Tier 3 Collaborator)"
          message={
            <span>
              You are signed in with a <strong>Tier 3 Member account</strong> without delegated network creation privileges.
              Network infrastructure creation is restricted to your <strong>Tier 2 workspace administrator</strong>.
            </span>
          }
        />
      )}

      {isTotalFull && (
        <NotificationBanner
          type="danger"
          title="Maximum Account Network Capacity Reached (9/9)"
          message={
            <span>
              You have reached the maximum allowed limit of <strong>9 total active networks</strong> (3 Public, 3 Private, 3 Consortium).
              To create a new network, please <strong>stop an unused network</strong> or <strong>delete an existing network</strong> from your Active Networks dashboard.
            </span>
          }
        />
      )}

      {!isTotalFull && isCategoryFull && (
        <NotificationBanner
          type="warning"
          title={`${activeTemplate.charAt(0).toUpperCase() + activeTemplate.slice(1)} Network Limit Reached (${quota?.used?.[activeTemplate] || 3}/3)`}
          message={
            <span>
              You already have <strong>{quota?.used?.[activeTemplate] || 3} of 3</strong> active {activeTemplate} networks.
              Each user can create at most 3 networks in this category regardless of unused slots in other network types.
              To create a new {activeTemplate} network, please <strong>stop an unused {activeTemplate} network</strong> or <strong>delete an existing {activeTemplate} network</strong> from your Active Networks dashboard.
            </span>
          }
        />
      )}
    </>
  );
}
