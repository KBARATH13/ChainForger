import { useEffect, useState } from 'react';
import {
  Copy,
  Check,
  Terminal,
  Wallet,
  StopCircle,
  HardDrive,
  Shield,
  RefreshCw,
  RotateCw,
  Trash2,
  Lock,
  Unplug
} from 'lucide-react';
import {
  createWalletGatewaySession,
  revokeWalletGatewaySession
} from '../../services/networkService';
import { fetchUserProfile } from '../../services/userService';
import {
  clearActiveWalletNetwork,
  getStoredWalletSession,
  isActiveWalletNetwork,
  storeWalletSession
} from '../../services/walletSessionStorage';
import './NetworkCard.css';

const WALLET_SESSION_EVENT = 'chainforger-wallet-session-changed';

const rpcUrlForConnection = (rpcUrl) => {
  const url = new URL(rpcUrl);
  url.searchParams.set('cfConnect', Date.now().toString(36));
  return url.toString();
};

const waitForEthereumChain = async (provider, expectedChainId, timeoutMs = 5000) => {
  const deadline = Date.now() + timeoutMs;
  let chainId = await provider.request({ method: 'eth_chainId' });
  let lastSwitchAt = 0;

  while (Date.now() < deadline &&
         String(chainId).toLowerCase() !== expectedChainId.toLowerCase()) {
    if (Date.now() - lastSwitchAt >= 750) {
      await provider.request({
        method: 'wallet_switchEthereumChain',
        params: [{ chainId: expectedChainId }]
      });
      lastSwitchAt = Date.now();
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
    chainId = await provider.request({ method: 'eth_chainId' });
  }

  return chainId;
};

export default function NetworkCard({
  network,
  userRole,
  userTier,
  userPermissions,
  onInspect,
  onViewLogs,
  onStop,
  onRestart,
  onDelete,
  busyAction
}) {
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState(false);
  const [walletBusy, setWalletBusy] = useState(false);
  const [walletError, setWalletError] = useState(null);
  const [walletSession, setWalletSession] = useState(() => {
    if (!isActiveWalletNetwork(network.networkId)) return null;
    const stored = getStoredWalletSession(network.networkId);
    return stored?.expiresAt && new Date(stored.expiresAt) > new Date() ? stored : null;
  });
  const gatewayUrl = network.gatewayUrl || network.rpcUrl;

  useEffect(() => {
    const handleWalletSessionChange = (event) => {
      if (event.detail?.networkId !== network.networkId) {
        setWalletSession(null);
      }
    };
    window.addEventListener(WALLET_SESSION_EVENT, handleWalletSessionChange);
    return () => window.removeEventListener(WALLET_SESSION_EVENT, handleWalletSessionChange);
  }, [network.networkId]);

  const copyRpc = async () => {
    try {
      await navigator.clipboard.writeText(gatewayUrl);
      setCopyError(false);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
      setCopyError(true);
    }
  };

  const isRunning = network.status === 'running';
  const isStarting = network.status === 'starting';
  const isAdmin = userRole === 'admin';
  const isBusy = Boolean(busyAction);

  const canDelete = userTier !== 'tier3_member' || userPermissions?.canDeleteNetwork !== false;
  const canStop = userTier !== 'tier3_member' || userPermissions?.canStopNetwork !== false;
  const canRestart = userTier !== 'tier3_member' || userPermissions?.canRestartNetwork !== false;
  const canViewLogs = userTier !== 'tier3_member' || userPermissions?.canViewLogs !== false;

  const connectMetaMask = async () => {
    setWalletError(null);
    if (!window.ethereum?.request) {
      setWalletError('MetaMask or another EIP-1193 wallet was not detected.');
      return;
    }
    setWalletBusy(true);
    let createdSession;
    try {
      const selectedAccounts = await window.ethereum.request({ method: 'eth_requestAccounts' });
      const selectedWalletAddress = selectedAccounts?.[0];
      if (!selectedWalletAddress) {
        throw new Error('MetaMask did not expose a wallet account.');
      }

      const profile = await fetchUserProfile();
      if (!profile.walletAddress) {
        throw new Error(
          'Connect a wallet in Profile before using MetaMask. This links your email account to a wallet and enables wallet sign-in.'
        );
      }
      if (profile.walletAddress.toLowerCase() !== selectedWalletAddress.toLowerCase()) {
        throw new Error(
          `MetaMask account ${selectedWalletAddress.slice(0, 8)}... is not the wallet linked to this workspace. Select your linked account or connect that wallet from Profile.`
        );
      }

      const storedSession = getStoredWalletSession(network.networkId);
      const previousSessionId = storedSession?.rpcUrl ? storedSession.id : undefined;
      createdSession = await createWalletGatewaySession(
        network.networkId,
        previousSessionId,
        selectedWalletAddress
      );
      const rpcUrl = createdSession.rpcUrl || storedSession?.rpcUrl;
      storeWalletSession(network.networkId, { ...createdSession, rpcUrl });
      window.dispatchEvent(new CustomEvent(WALLET_SESSION_EVENT, {
        detail: { networkId: network.networkId, sessionId: createdSession.id }
      }));
      if (rpcUrl) {
        await window.ethereum.request({
          method: 'wallet_addEthereumChain',
          params: [{
            chainId: createdSession.chainIdHex,
            chainName: createdSession.networkName,
            nativeCurrency: createdSession.nativeCurrency,
            rpcUrls: [rpcUrlForConnection(rpcUrl)]
          }]
        });
      }
      await window.ethereum.request({
        method: 'wallet_switchEthereumChain',
        params: [{ chainId: createdSession.chainIdHex }]
      });
      const connectedChainId = await waitForEthereumChain(
        window.ethereum,
        createdSession.chainIdHex
      );
      if (String(connectedChainId).toLowerCase() !== createdSession.chainIdHex.toLowerCase()) {
        throw new Error(
          `MetaMask is still connected to chain ${connectedChainId} instead of ${createdSession.chainIdHex}. Remove the stale custom network entry and reconnect.`
        );
      }

      const connectedAccounts = await window.ethereum.request({ method: 'eth_accounts' });
      const selectedAccount = connectedAccounts?.[0];
      if (!selectedAccount) {
        throw new Error('MetaMask did not expose the selected account after the network switch.');
      }
      await window.ethereum.request({
        method: 'eth_getBalance',
        params: [selectedAccount, 'latest']
      });
      setWalletSession(createdSession);
    } catch (err) {
      if (createdSession?.id) {
        await revokeWalletGatewaySession(createdSession.id).catch(() => {});
      }
      clearActiveWalletNetwork(network.networkId);
      setWalletSession(null);
      if (err?.code === -32602 && /nativeCurrency\.symbol/i.test(err.message || '')) {
        setWalletError(
          'MetaMask already has this chain ID with different currency metadata. Remove that custom network from MetaMask, then click Connect MetaMask again.'
        );
      } else if (err?.code === 4902) {
        setWalletError('MetaMask did not accept the network details. Remove any stale entry with the same chain ID and try again.');
      } else if (/connectivity|could not reach|invalid or expired/i.test(err?.message || '')) {
        setWalletError('MetaMask is using an expired or stale ChainForger RPC URL. Remove that custom network from MetaMask, then click Connect MetaMask again.');
      } else if (/unauthorized|401/i.test(err?.message || '') ||
                 /unauthorized/i.test(String(err?.data?.originalError?.message || ''))) {
        setWalletError(
          'MetaMask kept an older RPC URL for this network, and its grant was no longer valid. Remove this ChainForger custom network from MetaMask, then click Connect MetaMask again.'
        );
      } else {
        setWalletError(err.message || 'MetaMask connection failed.');
      }
    } finally {
      setWalletBusy(false);
    }
  };

  const disconnectMetaMask = async () => {
    const stored = getStoredWalletSession(network.networkId);
    let sessionId = walletSession?.id;
    if (!sessionId && stored) sessionId = stored.id;
    if (!sessionId) return;
    setWalletBusy(true);
    setWalletError(null);
    try {
      await revokeWalletGatewaySession(sessionId);
      clearActiveWalletNetwork(network.networkId);
      setWalletSession(null);
    } catch (err) {
      setWalletError(err.message || 'MetaMask gateway disconnect failed.');
    } finally {
      setWalletBusy(false);
    }
  };

  const category = (network.templateCategory || '').toLowerCase();
  const isPublic = category === 'public' || network.type === 'anvil';
  const isPrivate = category === 'private';
  const isConsortium = category === 'consortium';

  const typeLabel = isPublic
    ? 'Public Network'
    : isPrivate
    ? 'Private Network'
    : isConsortium
    ? 'Consortium Network'
    : network.type;

  const typeClass = isPublic
    ? 'card-type-public'
    : isPrivate
    ? 'card-type-private'
    : isConsortium
    ? 'card-type-consortium'
    : '';

  return (
    <div className="network-card">
      <div>
        {/* Card Header */}
        <div className="card-top">
          <div className="card-header-main">
            <div className="flex flex-wrap items-center gap-2 mb-1">
              <h3 className="card-title">
                {network.networkId}
              </h3>
              <span className={`card-type-tag ${typeClass}`}>
                {typeLabel}
              </span>
            </div>
            <p className="card-created">
              Created: {new Date(network.createdAt).toLocaleTimeString()}
            </p>
          </div>

          {/* Status Badge */}
          <div className={`badge-wrapper ${isRunning ? 'badge-running' : isStarting ? 'badge-starting' : 'badge-stopped'}`}>
            <div className="pulse-dot" />
            <span>{network.status}</span>
          </div>
        </div>

        {/* RPC & Connection Info */}
        <div className="card-info-box">
          <div className="card-info-label">
            JSON-RPC Endpoint
          </div>
          <div className="card-rpc-row">
            <code className="card-rpc-code">
              {gatewayUrl}
            </code>
            <button
              onClick={copyRpc}
              className="card-copy-btn"
              title="Copy RPC"
            >
              {copied ? <Check size={14} className="text-[#39ff14]" /> : <Copy size={14} />}
            </button>
          </div>
          {copyError && <p role="alert">Could not copy the gateway URL. Select and copy it manually.</p>}
          {walletError && <p role="alert" className="text-[#f87171]">{walletError}</p>}
          {walletSession && (
            <p className="card-wallet-status">
              MetaMask grant active until {new Date(walletSession.expiresAt).toLocaleTimeString()}.
              Connecting another ChainForger network automatically revokes this grant and switches MetaMask.
            </p>
          )}
        </div>

        {/* Metrics Grid */}
        <div className="card-meta-grid">
          <div className="card-meta-item">
            <span className="card-meta-sub">Chain ID</span>
            <span className="card-meta-val">{network.chainId || 31338}</span>
          </div>
          <div className="card-meta-item">
            <span className="card-meta-sub">Port Assigned</span>
            <span className="card-meta-val">:{network.port}</span>
          </div>
          <div className="card-meta-item">
            <span className="card-meta-sub">
              <HardDrive size={12} /> Gas Limit
            </span>
            <span className="card-meta-val">30,000,000</span>
          </div>
          <div className="card-meta-item">
            <span className="card-meta-sub">
              <Shield size={12} /> RBAC Vault
            </span>
            <span className="card-meta-val text-[#39ff14]">Active</span>
          </div>
        </div>
      </div>

      {/* Action Footer */}
      <div className="card-actions-container">
        <div className="card-actions-row">
          <button
            onClick={onInspect}
            className="card-action-btn"
            title="Inspect Genesis & Account Balances"
          >
            <Wallet size={14} />
            <span>Accounts</span>
          </button>

          <button
            onClick={onViewLogs}
            disabled={!canViewLogs}
            className={`card-action-btn ${!canViewLogs ? 'opacity-40 cursor-not-allowed' : ''}`}
            title={canViewLogs ? 'View Stream Logs' : 'Log access restricted'}
          >
            <Terminal size={14} />
            <span>Logs</span>
          </button>

          {walletSession ? (
            <button
              onClick={disconnectMetaMask}
              disabled={walletBusy}
              className="card-action-btn"
              title="Revoke this short-lived MetaMask gateway grant"
            >
              <Unplug size={14} />
              <span>{walletBusy ? 'Disconnecting...' : 'Disconnect Wallet'}</span>
            </button>
          ) : (
            <button
              onClick={connectMetaMask}
              disabled={walletBusy || !isRunning}
              className="card-action-btn"
              title="Connect MetaMask using a short-lived authenticated gateway grant"
            >
              <Wallet size={14} />
              <span>{walletBusy ? 'Connecting...' : 'Connect MetaMask'}</span>
            </button>
          )}
        </div>

        {!isAdmin && (
          <div className="card-actions-row card-actions-manage">
            {isRunning && (
              <button
                onClick={onStop}
                disabled={isBusy || !canStop}
                className="card-action-btn card-stop-btn"
                title={!canStop ? 'Stop action restricted' : 'Stop network'}
              >
                {busyAction === 'stop' ? <RefreshCw size={14} className="animate-spin" /> : <StopCircle size={14} />}
                <span>{busyAction === 'stop' ? 'Stopping...' : 'Stop'}</span>
              </button>
            )}
            <button
              onClick={onRestart}
              disabled={isBusy || isStarting || !canRestart}
              className="card-action-btn"
              title={!canRestart ? 'Restart action restricted' : 'Restart network'}
            >
              {busyAction === 'restart' ? <RefreshCw size={14} className="animate-spin" /> : <RotateCw size={14} />}
              <span>{busyAction === 'restart' ? 'Restarting...' : 'Restart'}</span>
            </button>
            {canDelete ? (
              <button
                onClick={onDelete}
                disabled={isBusy}
                className="card-action-btn card-delete-btn"
                title="Delete network"
              >
                {busyAction === 'delete' ? <RefreshCw size={14} className="animate-spin" /> : <Trash2 size={14} />}
                <span>{busyAction === 'delete' ? 'Deleting...' : 'Delete'}</span>
              </button>
            ) : (
              <button
                disabled
                className="card-action-btn opacity-40 cursor-not-allowed"
                title="Network deletion restricted: Tier 2 workspace administrator permission required"
              >
                <Lock size={14} className="text-[#f87171]" />
                <span>Delete (Locked)</span>
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
