import React from 'react';

export default function LoginForm({
  email,
  setEmail,
  password,
  setPassword,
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
          autoComplete="current-password"
          aria-invalid={Boolean(fieldErrors.password)}
          aria-describedby={fieldErrors.password ? 'auth-password-error' : undefined}
        />
        {fieldErrors.password && (
          <span id="auth-password-error" className="auth-field-error">
            {fieldErrors.password}
          </span>
        )}
      </div>

      <button type="submit" className="auth-btn" disabled={loading}>
        {loading ? 'Please wait...' : 'Sign in'}
      </button>
    </form>
  );
}
