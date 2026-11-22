import React from 'react';

export default function RegisterForm({
  email,
  setEmail,
  password,
  setPassword,
  workspaceType,
  setWorkspaceType,
  company,
  setCompany,
  wallet,
  setWallet,
  inviteCode,
  setInviteCode,
  fieldErrors,
  clearFieldError,
  loading,
  onSubmit
}) {
  return (
    <form noValidate onSubmit={onSubmit} className="auth-form">
      <div className="auth-field">
        <label className="auth-label" htmlFor="auth-email">Email address</label>
        <input
          id="auth-email"
          type="email"
          className="auth-input"
          placeholder="you@company.com"
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            clearFieldError('email');
          }}
          maxLength={254}
          autoComplete="email"
          aria-invalid={Boolean(fieldErrors.email)}
          aria-describedby={fieldErrors.email ? 'auth-email-error' : undefined}
        />
        {fieldErrors.email && (
          <span id="auth-email-error" className="auth-field-error">
            {fieldErrors.email}
          </span>
        )}
      </div>

      <div className="auth-field">
        <label className="auth-label" htmlFor="auth-password">Password</label>
        <input
          id="auth-password"
          type="password"
          className="auth-input"
          placeholder="Enter your password"
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
            clearFieldError('password');
          }}
          minLength={6}
          maxLength={128}
          autoComplete="new-password"
          aria-invalid={Boolean(fieldErrors.password)}
          aria-describedby={fieldErrors.password ? 'auth-password-error' : undefined}
        />
        {fieldErrors.password && (
          <span id="auth-password-error" className="auth-field-error">
            {fieldErrors.password}
          </span>
        )}
      </div>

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
        <label className="auth-label" htmlFor="auth-company-email">
          {workspaceType === 'individual' ? 'Developer / Project name' : 'Company or Organization name'}
        </label>
        <input
          id="auth-company-email"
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
          aria-describedby={fieldErrors.companyName ? 'auth-company-email-error' : undefined}
        />
        {fieldErrors.companyName && (
          <span id="auth-company-email-error" className="auth-field-error">
            {fieldErrors.companyName}
          </span>
        )}
      </div>

      <div className="auth-field">
        <label className="auth-label" htmlFor="auth-wallet">
          Public Ethereum address <span className="auth-optional">Optional</span>
        </label>
        <input
          id="auth-wallet"
          type="text"
          className="auth-input"
          placeholder="0x..."
          value={wallet}
          onChange={(e) => {
            setWallet(e.target.value);
            clearFieldError('walletAddress');
          }}
          maxLength={42}
          aria-invalid={Boolean(fieldErrors.walletAddress)}
          aria-describedby={fieldErrors.walletAddress ? 'auth-wallet-error' : undefined}
        />
        {fieldErrors.walletAddress && (
          <span id="auth-wallet-error" className="auth-field-error">
            {fieldErrors.walletAddress}
          </span>
        )}
      </div>

      <div className="auth-field">
        <label className="auth-label" htmlFor="auth-invite-code">
          Workspace Invite Code <span className="auth-optional">Optional · If joining an existing workspace</span>
        </label>
        <input
          id="auth-invite-code"
          type="text"
          className="auth-input"
          placeholder="e.g. CFG-A1B2C3"
          value={inviteCode}
          onChange={(e) => setInviteCode(e.target.value)}
          maxLength={24}
        />
      </div>

      <button type="submit" className="auth-btn" disabled={loading}>
        {loading ? 'Please wait...' : 'Create account'}
      </button>
    </form>
  );
}
