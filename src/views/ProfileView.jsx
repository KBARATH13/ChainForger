import { useEffect, useState } from 'react';
import { ethers } from 'ethers';
import {
  Check,
  Copy,
  Crown,
  Eye,
  Network,
  Play,
  Plus,
  Shield,
  Trash2,
  User,
  Users,
  Wallet
} from 'lucide-react';
import NotificationBanner from '../components/NotificationBanner';
import { requestWalletAccounts } from '../services/walletAccounts';
import {
  fetchUserProfile,
  fetchWalletLinkNonce,
  linkWalletAddress
} from '../services/userService';
import './ProfileView.css';

const tierDetails = {
  tier1_admin: {
    label: 'Tier 1 · Platform Admin',
    description: 'Platform-wide visibility and read-only organization auditing.',
    icon: Shield
  },
  tier2_owner: {
    label: 'Tier 2 · Workspace Owner',
    description: 'Owns the workspace and manages collaborators, permissions, and network resources.',
    icon: Crown
  },
  tier3_member: {
    label: 'Tier 3 · Workspace Member',
    description: 'Collaborator access limited by permissions delegated by the workspace owner.',
    icon: Users
  }
};

const permissionItems = [
  { key: 'canViewLogs', label: 'View network logs', icon: Eye },
  { key: 'canStopNetwork', label: 'Stop networks', icon: Shield },
  { key: 'canRestartNetwork', label: 'Restart networks', icon: Play },
  { key: 'canCreateNetwork', label: 'Deploy networks', icon: Plus },
  { key: 'canDeleteNetwork', label: 'Delete networks', icon: Trash2 }
];

const displayValue = (value) => value || 'Not available';

const displayRole = (profile) => {
  if (profile.role !== 'developer') return displayValue(profile.role);
  if (profile.tier !== 'tier2_owner') return 'developer';
  return profile.workspaceType === 'individual' ? 'individual developer' : 'company owner';
};

export default function ProfileView() {
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [walletAccounts, setWalletAccounts] = useState([]);
  const [selectedWalletAddress, setSelectedWalletAddress] = useState('');
  const [walletBusy, setWalletBusy] = useState(false);
  const [walletActionError, setWalletActionError] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let active = true;

    fetchUserProfile()
      .then((nextProfile) => {
        if (active) setProfile(nextProfile);
      })
      .catch((err) => {
        if (active) setError(err.message || 'Unable to load your profile.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const chooseWalletAccount = async () => {
    setError('');
    setSuccess('');
    setWalletActionError('');
    if (!window.ethereum) {
      setWalletActionError('MetaMask or another Web3 wallet extension was not detected in this browser.');
      return;
    }

    setWalletBusy(true);
    try {
      const accounts = await requestWalletAccounts(window.ethereum);
      if (accounts.length === 0) {
        throw new Error('No wallet accounts are available. Choose an account in your wallet and try again.');
      }
      setWalletAccounts(accounts);
      setSelectedWalletAddress(accounts[0]);
    } catch (err) {
      const rejected = String(err?.code) === '4001' || err?.code === 'ACTION_REJECTED';
      setWalletActionError(rejected
        ? 'Wallet connection canceled. Your account was not changed.'
        : err.message || 'Unable to connect to your wallet.');
    } finally {
      setWalletBusy(false);
    }
  };

  const connectWallet = async () => {
    if (!selectedWalletAddress) {
      await chooseWalletAccount();
      return;
    }

    setWalletBusy(true);
    setError('');
    setSuccess('');
    setWalletActionError('');
    try {
      const address = ethers.getAddress(selectedWalletAddress);
      const provider = new ethers.BrowserProvider(window.ethereum);
      const signer = await provider.getSigner(address);
      const nonce = await fetchWalletLinkNonce(address);
      const message = [
        `${window.location.host} wants you to sign in with your Ethereum account:`,
        address,
        '',
        'Link this wallet to your ChainForger account',
        '',
        `URI: ${window.location.origin}`,
        'Version: 1',
        'Chain ID: 1',
        `Nonce: ${nonce}`,
        `Issued At: ${new Date().toISOString()}`
      ].join('\n');
      const signature = await signer.signMessage(message);
      const result = await linkWalletAddress({
        walletAddress: address,
        message,
        signature
      });

      setProfile((current) => ({
        ...current,
        walletAddress: result.walletAddress
      }));
      setWalletAccounts([]);
      setSelectedWalletAddress('');
      setSuccess('Wallet connected. You can now sign in with this wallet address.');
    } catch (err) {
      const rejected = String(err?.code) === '4001' || err?.code === 'ACTION_REJECTED';
      setWalletActionError(rejected
        ? 'Wallet signature canceled. Your account was not changed.'
        : err.message || 'Unable to verify and connect this wallet.');
    } finally {
      setWalletBusy(false);
    }
  };

  const copyWallet = async () => {
    if (!profile?.walletAddress) return;
    try {
      await navigator.clipboard.writeText(profile.walletAddress);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError('Unable to copy the wallet address. Select and copy it manually.');
    }
  };

  if (loading) {
    return <div className="profile-loading">Loading profile...</div>;
  }

  if (!profile) {
    return (
      <div className="profile-page">
        {error && (
          <NotificationBanner
            type="error"
            title="Profile Unavailable"
            message={error}
            onClose={() => setError('')}
          />
        )}
      </div>
    );
  }

  const tier = tierDetails[profile.tier] || tierDetails.tier3_member;
  const TierIcon = tier.icon;
  const allowedPermissions = permissionItems.filter((item) => profile.permissions?.[item.key]);
  const managementActions = profile.tier === 'tier1_admin'
    ? ['Inspect networks across organizations', 'Audit organization membership']
    : profile.tier === 'tier2_owner'
      ? ['Invite collaborators', 'Manage delegated permissions', 'Revoke and restore member access']
      : ['Use owner-delegated workspace permissions'];

  return (
    <div className="profile-page">
      <div className="profile-heading">
        <div>
          <span className="profile-kicker">ACCOUNT CONTROL</span>
          <h2>Your profile</h2>
          <p>Review your identity, workspace role, permissions, and wallet authentication status.</p>
        </div>
        <div className="profile-status">
          <span className={`profile-status-dot ${profile.membershipStatus === 'active' ? 'is-active' : ''}`} />
          {profile.membershipStatus === 'active' ? 'Active access' : displayValue(profile.membershipStatus)}
        </div>
      </div>

      {error && (
        <NotificationBanner
          type="error"
          title="Profile Action Failed"
          message={error}
          onClose={() => setError('')}
        />
      )}
      {success && (
        <NotificationBanner
          type="success"
          title="Wallet Connected"
          message={success}
          onClose={() => setSuccess('')}
        />
      )}

      <section className="profile-grid">
        <article className="profile-card profile-identity-card">
          <div className="profile-avatar"><User size={28} /></div>
          <div className="profile-identity">
            <h3>{displayValue(profile.email)}</h3>
            <span>{displayValue(profile.companyName)}</span>
          </div>
          <dl className="profile-details">
            <div>
              <dt>Workspace type</dt>
              <dd>{profile.workspaceType === 'individual' ? 'Individual developer' : 'Company workspace'}</dd>
            </div>
            <div>
              <dt>Role</dt>
              <dd>{displayRole(profile)}</dd>
            </div>
            <div>
              <dt>Member since</dt>
              <dd>{profile.createdAt ? new Date(profile.createdAt).toLocaleDateString('en-GB') : 'Not available'}</dd>
            </div>
          </dl>
        </article>

        <article className="profile-card profile-tier-card">
          <div className="profile-card-icon"><TierIcon size={22} /></div>
          <span className="profile-card-label">ACCESS LEVEL</span>
          <h3>{tier.label}</h3>
          <p>{tier.description}</p>
          <div className="profile-management-list">
            {managementActions.map((action) => (
              <span key={action}><Check size={14} /> {action}</span>
            ))}
          </div>
        </article>

        <article className="profile-card profile-permissions-card">
          <div className="profile-card-title">
            <Network size={20} />
            <h3>Network abilities</h3>
          </div>
          <div className="profile-permissions">
            {permissionItems.map(({ key, label, icon: Icon }) => {
              const allowed = Boolean(profile.permissions?.[key]);
              return (
                <div className={`profile-permission ${allowed ? 'is-allowed' : 'is-restricted'}`} key={key}>
                  <Icon size={16} />
                  <span>{label}</span>
                  <strong>{allowed ? 'Allowed' : 'Restricted'}</strong>
                </div>
              );
            })}
          </div>
          {allowedPermissions.length === 0 && profile.tier !== 'tier1_admin' && (
            <p className="profile-permission-note">No network actions are delegated to this account.</p>
          )}
        </article>

        <article className="profile-card profile-wallet-card">
          <div className="profile-card-title">
            <Wallet size={20} />
            <h3>Wallet sign-in</h3>
          </div>
          {profile.walletAddress ? (
            <>
              <p>Your wallet is connected and may be used to sign in without a password.</p>
              <div className="profile-wallet-address">
                <code>{ethers.getAddress(profile.walletAddress)}</code>
                <button type="button" onClick={() => void copyWallet()} aria-label="Copy wallet address">
                  {copied ? <Check size={16} /> : <Copy size={16} />}
                </button>
              </div>
              <span className="profile-wallet-status"><Check size={14} /> Connected</span>
            </>
          ) : (
            <>
              <p>Connect a wallet to prove ownership and enable wallet-address sign in for this account.</p>
              {walletActionError && (
                <div className="profile-wallet-error" role="alert" tabIndex={-1} autoFocus>
                  <strong>Wallet connection failed</strong>
                  <span>{walletActionError}</span>
                </div>
              )}
              {walletAccounts.length > 0 ? (
                <div className="profile-wallet-selector">
                  <label htmlFor="profile-wallet-account">Wallet account</label>
                  <select
                    id="profile-wallet-account"
                    value={selectedWalletAddress}
                    onChange={(event) => setSelectedWalletAddress(event.target.value)}
                    disabled={walletBusy}
                  >
                    {walletAccounts.map((account, index) => (
                      <option key={account} value={account}>
                        Account {index + 1} · {account.slice(0, 8)}...{account.slice(-6)}
                      </option>
                    ))}
                  </select>
                  <button type="button" onClick={() => void connectWallet()} disabled={walletBusy}>
                    {walletBusy ? 'Confirm in wallet...' : 'Link wallet & enable sign-in'}
                  </button>
                </div>
              ) : (
                <button
                  className="profile-connect-wallet"
                  type="button"
                  onClick={() => void chooseWalletAccount()}
                  disabled={walletBusy}
                >
                  <Wallet size={16} />
                  {walletBusy ? 'Opening wallet...' : 'Connect wallet'}
                </button>
              )}
              <span className="profile-wallet-note">No transaction or gas fee is required.</span>
            </>
          )}
        </article>
      </section>
    </div>
  );
}
