import { useState } from 'react';
import { loginUser, registerUser, getSiweNonce, verifySiwe, registerWallet } from '../services/authService';
import { requestWalletAccounts } from '../services/walletAccounts';
import { ethers } from 'ethers';
import NotificationBanner from '../components/NotificationBanner';
import LoginForm from '../components/Auth/LoginForm';
import RegisterForm from '../components/Auth/RegisterForm';
import WalletConnect from '../components/Auth/WalletConnect';
import './AuthView.css';

const walletRequestErrorMessage = (error) => {
  const isRejected = error?.code === 'ACTION_REJECTED' ||
    String(error?.code) === '4001' ||
    String(error?.info?.error?.code) === '4001' ||
    String(error?.error?.code) === '4001';

  if (error?.message?.startsWith('No wallet accounts are available')) {
    return error.message;
  }

  return isRejected
    ? 'Wallet request canceled. No account was created or signed in.'
    : 'The wallet request could not be completed. Check your wallet and try again.';
};

const normalizeCompanyName = (value) => value.trim().replace(/\s+/g, ' ');
const getEmailError = (value) => {
  const email = value.trim();
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    ? ''
    : 'Enter a valid email address.';
};
const getCompanyNameError = (value) => {
  const name = normalizeCompanyName(value);
  if (!name) return 'Company / individual name is required.';
  if (name.length > 100) return 'Company / individual name must be 100 characters or fewer.';
  return '';
};

/**
 * AuthView – Email/password developer access and wallet authentication.
 * Props:
 *   onSuccess(token, user) – called after successful authentication
 *   onBack()         – called when user clicks "← Back to home"
 */
export default function AuthView({ onSuccess, onRegisterSuccess = onSuccess, onBack }) {
  const [mode, setMode] = useState('login'); // 'login' | 'register'
  const [authTab, setAuthTab] = useState('email'); // 'email' | 'wallet'
  const [workspaceType, setWorkspaceType] = useState('company'); // 'company' | 'individual'
  const [inviteCode, setInviteCode] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [company, setCompany] = useState('');
  const [wallet, setWallet] = useState('');
  const [walletAccounts, setWalletAccounts] = useState([]);
  const [selectedWalletAddress, setSelectedWalletAddress] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});

  const clearFieldError = (field) => {
    setFieldErrors((current) => ({ ...current, [field]: '' }));
  };

  const resetWalletAccountSelection = () => {
    setWalletAccounts([]);
    setSelectedWalletAddress('');
  };

  // Standard Email & Password Submit
  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    const errors = {};

    const emailError = getEmailError(email);
    if (emailError) errors.email = emailError;
    if (!password) errors.password = 'Password is required.';
    else if (mode === 'register' && password.trim().length === 0) {
      errors.password = 'Password cannot contain only spaces.';
    } else if (mode === 'register' && password.length < 6) {
      errors.password = 'Password must be at least 6 characters.';
    } else if (mode === 'register' && password.length > 128) {
      errors.password = 'Password must be 128 characters or fewer.';
    }

    if (mode === 'register') {
      const companyError = getCompanyNameError(company);
      if (companyError) errors.companyName = companyError;
      if (wallet.trim() && !ethers.isAddress(wallet.trim())) {
        errors.walletAddress = 'Enter a valid Ethereum address or leave this optional field blank.';
      }
    }

    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;

    setLoading(true);
    try {
      if (mode === 'register') {
        const data = await registerUser({
          email: email.trim(),
          password,
          companyName: normalizeCompanyName(company),
          walletAddress: wallet ? wallet.trim() : undefined,
          workspaceType,
          inviteCode: inviteCode.trim() || undefined
        });
        onRegisterSuccess(data.token, data.user);
      } else {
        const data = await loginUser({ email: email.trim(), password });
        onSuccess(data.token, data.user);
      }
    } catch (err) {
      setError(err.message || 'Authentication failed. Please verify credentials or backend status.');
    } finally {
      setLoading(false);
    }
  };

  const handleWalletAccountSelection = async () => {
    setError('');
    setFieldErrors({});

    const walletProvider = window.ethereum;
    if (!walletProvider) {
      setError('MetaMask or Web3 wallet extension was not detected in this browser.');
      return;
    }

    setLoading(true);
    try {
      const accounts = await requestWalletAccounts(walletProvider);
      const availableAccounts = [...new Set(
        accounts.filter((account) => typeof account === 'string' && ethers.isAddress(account))
      )];
      if (availableAccounts.length === 0) {
        throw new Error('No wallet accounts are available. Choose an account in your wallet and try again.');
      }

      setWalletAccounts(availableAccounts);
      setSelectedWalletAddress(availableAccounts[0]);
    } catch (walletError) {
      setError(walletRequestErrorMessage(walletError));
    } finally {
      setLoading(false);
    }
  };

  // Web3 SIWE sign-in and registration
  const handleSiweLogin = async () => {
    setError('');
    setFieldErrors({});

    if (!window.ethereum) {
      setError('MetaMask or Web3 wallet extension was not detected in this browser.');
      return;
    }

    if (!selectedWalletAddress) {
      setError('Choose a wallet account before continuing.');
      return;
    }

    if (mode === 'register') {
      const companyError = getCompanyNameError(company);
      if (companyError) {
        setFieldErrors({ companyName: companyError });
        return;
      }
    }

    setLoading(true);
    try {
      let signer;
      const address = selectedWalletAddress;
      let provider;
      let accounts;
      try {
        provider = new ethers.BrowserProvider(window.ethereum);
        accounts = await provider.send('eth_accounts', []);
      } catch (walletError) {
        throw new Error(walletRequestErrorMessage(walletError), { cause: walletError });
      }

      if (!accounts.some((account) => account.toLowerCase() === address.toLowerCase())) {
        resetWalletAccountSelection();
        throw new Error('The selected account is no longer shared with this site. Choose an account again.');
      }

      try {
        signer = await provider.getSigner(address);
      } catch (walletError) {
        throw new Error(walletRequestErrorMessage(walletError), { cause: walletError });
      }

      // 1. Get cryptographic nonce for this wallet address
      const nonce = await getSiweNonce(address);

      // 2. Prepare EIP-4361 standard statement message
      const siweMsg = [
        `${window.location.host} wants you to sign in with your Ethereum account:`,
        address,
        '',
        'Sign in to ChainForger dashboard (No Gas Required)',
        '',
        `URI: ${window.location.origin}`,
        'Version: 1',
        'Chain ID: 1',
        `Nonce: ${nonce}`,
        `Issued At: ${new Date().toISOString()}`,
      ].join('\n');

      // 3. Request off-chain zero-gas cryptographic signature from user's wallet
      let signature;
      try {
        signature = await signer.signMessage(siweMsg);
      } catch (walletError) {
        throw new Error(walletRequestErrorMessage(walletError), { cause: walletError });
      }

      // 4. Send signature to backend for validation
      const payload = {
        address,
        message: siweMsg,
        signature
      };
      const verifyData = mode === 'register'
        ? await registerWallet({
            ...payload,
            companyName: normalizeCompanyName(company),
            workspaceType,
            inviteCode: inviteCode.trim() || undefined
          })
        : await verifySiwe(payload);

      if (mode === 'register') {
        onRegisterSuccess(verifyData.token, verifyData.user);
      } else {
        onSuccess(verifyData.token, verifyData.user);
      }
    } catch (err) {
      setError(err.message || 'Web3 wallet signature verification failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="auth-bg">
      <div className="auth-topbar">
        <button className="auth-back-btn" onClick={onBack}>← Back to home</button>
      </div>

      <main className="auth-layout">
        <aside className="auth-aside">
          <div className="auth-aside-brand">
            <span className="auth-brand-icon">⛓</span>
            <span>CHAINFORGER</span>
          </div>
          <div className="auth-aside-copy">
            <span className="auth-aside-kicker">BLOCKCHAIN CONTROL PLANE</span>
            <h1>Infrastructure<br /><span>under your control.</span></h1>
            <p>Secure access to your networks, deployments, and on-chain audit tools.</p>
          </div>
          <div className="auth-aside-security">
            <span className="auth-security-indicator" />
            <div>
              <strong>Wallet keys stay yours</strong>
              <span>Wallet verification is gas-free. Your private key never leaves your wallet.</span>
            </div>
          </div>
          <div className="auth-aside-grid" aria-hidden="true">
            <span />
            <span />
            <span />
            <span />
          </div>
        </aside>

        <section className="auth-card" aria-labelledby="auth-title">
          <div className="auth-brand">
            <span className="auth-brand-icon">⛓</span>
            <span className="auth-brand-name">ChainForger</span>
          </div>

          <div className="auth-card-heading">
            <span className="auth-card-kicker">
              {authTab === 'wallet' ? 'WALLET ACCESS' : 'ACCOUNT ACCESS'}
            </span>
            <h2 id="auth-title" className="auth-title">
              {authTab === 'wallet'
                ? mode === 'register' ? 'Create wallet account' : 'Welcome back'
                : mode === 'register' ? 'Create your account' : 'Welcome back'}
            </h2>
            <p className="auth-subtitle">
              {authTab === 'wallet'
                ? mode === 'register'
                  ? 'Create a new organization with your wallet.'
                  : 'Sign in securely with a registered wallet.'
                : mode === 'register'
                  ? 'Set up your organization access.'
                  : 'Sign in to continue to ChainForger.'}
            </p>
          </div>

          {error && (
            <NotificationBanner
              type="error"
              title="Authentication Issue"
              message={error}
              onClose={() => setError('')}
            />
          )}

          <div className="auth-tabs" role="tablist" aria-label="Sign-in method">
            <button
              type="button"
              role="tab"
              aria-selected={authTab === 'email'}
              className={`auth-tab ${authTab === 'email' ? 'auth-tab-active' : ''}`}
              onClick={() => { setAuthTab('email'); setError(''); setFieldErrors({}); resetWalletAccountSelection(); }}
            >
              Email
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={authTab === 'wallet'}
              className={`auth-tab ${authTab === 'wallet' ? 'auth-tab-active' : ''}`}
              onClick={() => { setAuthTab('wallet'); setError(''); setFieldErrors({}); resetWalletAccountSelection(); }}
            >
              Wallet
            </button>
          </div>

          {/* Conditional Form Render based on authTab and mode */}
          {authTab === 'email' ? (
            mode === 'login' ? (
              <LoginForm
                email={email}
                setEmail={setEmail}
                password={password}
                setPassword={setPassword}
                fieldErrors={fieldErrors}
                clearFieldError={clearFieldError}
                loading={loading}
                onSubmit={handleSubmit}
              />
            ) : (
              <RegisterForm
                email={email}
                setEmail={setEmail}
                password={password}
                setPassword={setPassword}
                workspaceType={workspaceType}
                setWorkspaceType={setWorkspaceType}
                company={company}
                setCompany={setCompany}
                wallet={wallet}
                setWallet={setWallet}
                inviteCode={inviteCode}
                setInviteCode={setInviteCode}
                fieldErrors={fieldErrors}
                clearFieldError={clearFieldError}
                loading={loading}
                onSubmit={handleSubmit}
              />
            )
          ) : (
            <WalletConnect
              mode={mode}
              workspaceType={workspaceType}
              setWorkspaceType={setWorkspaceType}
              company={company}
              setCompany={setCompany}
              inviteCode={inviteCode}
              setInviteCode={setInviteCode}
              fieldErrors={fieldErrors}
              clearFieldError={clearFieldError}
              loading={loading}
              walletAccounts={walletAccounts}
              selectedWalletAddress={selectedWalletAddress}
              setSelectedWalletAddress={setSelectedWalletAddress}
              onChooseWalletAccount={handleWalletAccountSelection}
              onSiweSubmit={handleSiweLogin}
            />
          )}

          {/* Mode Switch Toggle Footer */}
          {authTab === 'wallet' ? (
            <p className="auth-toggle">
              {mode === 'register' ? (
                <>
                  Already registered?{' '}
                  <button type="button" className="auth-toggle-btn" onClick={() => { setMode('login'); setError(''); setFieldErrors({}); resetWalletAccountSelection(); }}>
                    Sign in
                  </button>
                </>
              ) : (
                <>
                  New organization?{' '}
                  <button type="button" className="auth-toggle-btn" onClick={() => { setMode('register'); setError(''); setFieldErrors({}); resetWalletAccountSelection(); }}>
                    Register a wallet
                  </button>
                </>
              )}
            </p>
          ) : (
            <p className="auth-toggle">
              {mode === 'register' ? (
                <>
                  Already have an account?{' '}
                  <button type="button" className="auth-toggle-btn" onClick={() => { setMode('login'); setError(''); setFieldErrors({}); }}>
                    Sign in
                  </button>
                </>
              ) : (
                <>
                  New to ChainForger?{' '}
                  <button type="button" className="auth-toggle-btn" onClick={() => { setMode('register'); setError(''); setFieldErrors({}); }}>
                    Create an account
                  </button>
                </>
              )}
            </p>
          )}
        </section>
      </main>
    </div>
  );
}
