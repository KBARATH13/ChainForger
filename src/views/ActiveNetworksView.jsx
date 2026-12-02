import { useState } from 'react';
import { Activity, RefreshCw, PlusCircle } from 'lucide-react';
import NetworkCard from '../components/Networks/NetworkCard';
import AccountModal from '../components/Data/AccountModal';
import LogsModal from '../components/Data/LogsModal';
import ConfirmDialog from '../components/ConfirmDialog';
import NotificationBanner from '../components/NotificationBanner';
import { deleteNetwork, restartNetwork, stopNetwork } from '../services/networkService';
import './ActiveNetworksView.css';

export default function ActiveNetworksView({
  networks = [],
  loading = false,
  error = null,
  onRefresh,
  onDeployClick,
  userRole,
  userTier,
  userPermissions
}) {
  const [selectedAccountNetwork, setSelectedAccountNetwork] = useState(null);
  const [selectedLogNetwork, setSelectedLogNetwork] = useState(null);
  const [busyAction, setBusyAction] = useState(null);
  const [actionError, setActionError] = useState(null);
  const [actionSuccess, setActionSuccess] = useState(null);
  const [pendingAction, setPendingAction] = useState(null);

  const runNetworkAction = async ({ networkId, action, actionFn }) => {
    setBusyAction({ networkId, action });
    setActionError(null);
    setActionSuccess(null);
    try {
      await actionFn(networkId);
      const actionLabels = {
        stop: 'stopped',
        restart: 'restarted',
        delete: 'deleted and removed'
      };
      setActionSuccess(`Network "${networkId}" was successfully ${actionLabels[action] || action}.`);
      if (onRefresh) onRefresh();
    } catch (err) {
      setActionError(err.message || `Failed to ${action} network ${networkId}`);
    } finally {
      setBusyAction(null);
      setPendingAction(null);
    }
  };

  const requestNetworkAction = (networkId, action, actionFn) => {
    const copy = {
      stop: {
        title: `Stop ${networkId}?`,
        message: 'Containers will stop and the deployment bridge will be removed. Managed chain state remains in its retained volume.',
        confirmLabel: 'Stop network'
      },
      restart: {
        title: `Restart ${networkId}?`,
        message: 'ChainForger will stop the current runtime and recreate the recorded topology from its persisted configuration and state.',
        confirmLabel: 'Restart network'
      },
      delete: {
        title: `Delete ${networkId}?`,
        message: 'This removes the deployment containers and database record. Managed state is retained for one calendar month; this action does not delete unrelated resources.',
        confirmLabel: 'Delete network'
      }
    }[action];
    setPendingAction({ networkId, action, actionFn, ...copy });
  };

  const isAdmin = userRole === 'admin';
  const canDeploy = userTier !== 'tier3_member' || userPermissions?.canCreateNetwork !== false;

  return (
    <div>
      {/* Top Header */}
      <div className="networks-header">
        <div>
          <h2 className="networks-title">
            <Activity className="text-[#39ff14]" size={28} />
            {isAdmin ? 'Network Explorer' : 'Active Sandbox Networks'}
          </h2>
          <p className="networks-desc">
            {isAdmin
              ? 'Inspect account state and operational logs for network deployments across organizations.'
              : 'Manage your EVM networks, inspect states, and monitor console logs.'}
          </p>
        </div>

        <div className="networks-actions">
          <button
            className="action-btn"
            onClick={onRefresh}
            disabled={loading}
          >
            <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
            <span>Sync</span>
          </button>

          {!isAdmin && canDeploy && (
            <button
              className="action-btn action-btn-primary"
              onClick={onDeployClick}
            >
              <PlusCircle size={16} />
              <span>Deploy New Sandbox</span>
            </button>
          )}
        </div>
      </div>

      {/* Action Success Notification */}
      {actionSuccess && (
        <NotificationBanner
          type="success"
          title="Action Completed"
          message={actionSuccess}
          onClose={() => setActionSuccess(null)}
        />
      )}

      {/* Global Errors or Action Errors */}
      {(error || actionError) && (
        <NotificationBanner
          type="error"
          title="Control Plane Connection Issue"
          message={error || actionError}
          onClose={() => setActionError(null)}
        />
      )}

      {/* Empty State */}
      {!loading && networks.length === 0 && (
        <div className="networks-empty-state">
          <div className="empty-icon-wrapper">
            <Activity size={32} />
          </div>
          <h3 className="empty-title">No Active Blockchain Networks</h3>
          <p className="empty-desc">
            {isAdmin
              ? 'There are no network deployments to inspect.'
              : 'You do not currently have any localized Anvil sandboxes or Docker consortium networks initialized. Create one in seconds.'}
          </p>
          {!isAdmin && canDeploy && (
            <button
              className="action-btn action-btn-primary"
              onClick={onDeployClick}
            >
              <PlusCircle size={16} />
              <span>Deploy Your First Sandbox</span>
            </button>
          )}
        </div>
      )}

      {/* Active Grid */}
      <div className="networks-grid">
        {networks.map((network) => (
          <NetworkCard
            key={network.networkId}
            network={network}
            userRole={userRole}
            userTier={userTier}
            userPermissions={userPermissions}
            onInspect={() => setSelectedAccountNetwork(network)}
            onViewLogs={() => setSelectedLogNetwork(network)}
            onStop={() => requestNetworkAction(
              network.networkId,
              'stop',
              stopNetwork
            )}
            onRestart={() => requestNetworkAction(
              network.networkId,
              'restart',
              restartNetwork
            )}
            onDelete={() => requestNetworkAction(
              network.networkId,
              'delete',
              deleteNetwork
            )}
            busyAction={busyAction?.networkId === network.networkId ? busyAction.action : null}
          />
        ))}
      </div>

      <ConfirmDialog
        open={Boolean(pendingAction)}
        title={pendingAction?.title}
        message={pendingAction?.message}
        confirmLabel={pendingAction?.confirmLabel}
        danger={pendingAction?.action === 'delete'}
        busy={Boolean(busyAction)}
        onCancel={() => {
          if (!busyAction) setPendingAction(null);
        }}
        onConfirm={() => pendingAction && runNetworkAction(pendingAction)}
      />

      {/* Account Inspector Modal */}
      {selectedAccountNetwork && (
        <AccountModal
          network={selectedAccountNetwork}
          onClose={() => setSelectedAccountNetwork(null)}
        />
      )}

      {/* Logs Modal */}
      {selectedLogNetwork && (
        <LogsModal
          network={selectedLogNetwork}
          onClose={() => setSelectedLogNetwork(null)}
        />
      )}
    </div>
  );
}
