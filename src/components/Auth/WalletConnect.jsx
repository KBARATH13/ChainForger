export default function WalletConnect({
  mode,
  workspaceType,
  setWorkspaceType,
  company,
  setCompany,
  inviteCode,
  setInviteCode,
  fieldErrors,
  clearFieldError,
  loading,
  walletAccounts,
  selectedWalletAddress,
  setSelectedWalletAddress,
  onChooseWalletAccount,
  onSiweSubmit
}) {
  return (
    <div className="auth-form">
      {mode === 'register' && (
        <>
          {/* Workspace Archetype Selector */}
          <div className="auth-field">
            <label className="auth-label">Workspace Archetype</label>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem', marginTop: '0.25rem' }}>
              <button
                type="button"
                style={{
                  padding: '0.5rem',
                  fontSize: '0.75rem',
                  borderRadius: '6px',
                  border: workspaceType === 'company' ? '1px solid #42e6b5' : '1px solid #25384a',
                  background: workspaceType === 'company' ? 'rgba(66,230,181,0.12)' : '#131f30',
                  color: workspaceType === 'company' ? '#42e6b5' : '#8fa5b8',
                  textAlign: 'left',
                  cursor: 'pointer'
                }}
                onClick={() => setWorkspaceType('company')}
              >
                <strong style={{ display: 'block', marginBottom: '0.15rem' }}>🏢 Enterprise Org</strong>
                <span style={{ fontSize: '0.65rem', opacity: 0.8 }}>Companies & teams</span>
              </button>
              <button
                type="button"
                style={{
                  padding: '0.5rem',
                  fontSize: '0.75rem',
                  borderRadius: '6px',
                  border: workspaceType === 'individual' ? '1px solid #42e6b5' : '1px solid #25384a',
                  background: workspaceType === 'individual' ? 'rgba(66,230,181,0.12)' : '#131f30',
                  color: workspaceType === 'individual' ? '#42e6b5' : '#8fa5b8',
                  textAlign: 'left',
                  cursor: 'pointer'
                }}
                onClick={() => setWorkspaceType('individual')}
              >
                <strong style={{ display: 'block', marginBottom: '0.15rem' }}>💻 Solo Builder</strong>
                <span style={{ fontSize: '0.65rem', opacity: 0.8 }}>Devs & peer circles</span>
              </button>
            </div>
          </div>

          <div className="auth-field">
            <label className="auth-label" htmlFor="auth-company-wallet">
              {workspaceType === 'individual' ? 'Developer / Project name' : 'Company or Organization name'}
            </label>
            <input
              id="auth-company-wallet"
              type="text"
              className="auth-input"
              placeholder={workspaceType === 'individual' ? 'My Dev Lab' : 'Acme Corp'}
              value={company}
              onChange={(e) => {
                setCompany(e.target.value);
                clearFieldError('companyName');
              }}
              maxLength={100}
              aria-invalid={Boolean(fieldErrors.companyName)}
              aria-describedby={fieldErrors.companyName ? 'auth-company-wallet-error' : undefined}
            />
            {fieldErrors.companyName && (
              <span id="auth-company-wallet-error" className="auth-field-error">
                {fieldErrors.companyName}
              </span>
            )}
          </div>

          <div className="auth-field">
            <label className="auth-label" htmlFor="auth-invite-code-wallet">
              Workspace Invite Code <span className="auth-optional">Optional · If joining an existing workspace</span>
            </label>
            <input
              id="auth-invite-code-wallet"
              type="text"
              className="auth-input"
              placeholder="e.g. CFG-A1B2C3"
              value={inviteCode}
              onChange={(e) => setInviteCode(e.target.value)}
              maxLength={24}
            />
          </div>
        </>
      )}

      <p className="auth-wallet-note">
        {mode === 'register'
          ? 'Company names are unique. Invite teammates after registration.'
          : 'Choose the wallet account you want to use before signing in. No transaction or gas fee is required.'}
      </p>

      {walletAccounts.length > 0 && (
        <div className="auth-field">
          <label className="auth-label" htmlFor="auth-wallet-account">
            Choose wallet account
          </label>
          <select
            id="auth-wallet-account"
            className="auth-input"
            value={selectedWalletAddress}
            onChange={(event) => setSelectedWalletAddress(event.target.value)}
            disabled={loading}
          >
            {walletAccounts.map((account, index) => (
              <option key={account} value={account}>
                Account {index + 1} · {account.slice(0, 6)}...{account.slice(-4)}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="auth-account-switch-btn"
            onClick={onChooseWalletAccount}
            disabled={loading}
          >
            Choose a different account in wallet
          </button>
        </div>
      )}

      <button
        type="button"
        onClick={walletAccounts.length > 0 ? onSiweSubmit : onChooseWalletAccount}
        disabled={loading}
        className="auth-btn auth-btn-wallet"
      >
        {loading
          ? walletAccounts.length > 0 ? 'Confirm in wallet...' : 'Opening wallet...'
          : walletAccounts.length > 0
            ? mode === 'register' ? 'Register with selected account' : 'Sign in with selected account'
            : 'Choose wallet account'}
      </button>
    </div>
  );
}
