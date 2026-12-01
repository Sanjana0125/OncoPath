import React, { useState } from 'react';
import { api, setStoredAuth } from '../utils/api';

export default function AuthView({ onLoginSuccess }) {
  const [isRegister, setIsRegister] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const toggleMode = () => {
    setIsRegister(prev => !prev);
    setError('');
    setPassword('');
    setConfirmPassword('');
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    // Client-side validations
    const cleanEmail = email.trim();
    if (!cleanEmail) {
      setError('Please enter your email address.');
      return;
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(cleanEmail)) {
      setError('Please enter a valid institutional or research email address.');
      return;
    }

    if (!password) {
      setError('Please enter your password.');
      return;
    }

    if (isRegister) {
      if (!name.trim()) {
        setError('Please enter your full name and credentials.');
        return;
      }
      if (password.length < 6) {
        setError('Password must contain at least 6 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match. Please verify your password entry.');
        return;
      }
    }

    setLoading(true);
    try {
      let res;
      if (isRegister) {
        res = await api.register(name.trim(), cleanEmail, password);
      } else {
        res = await api.login(cleanEmail, password);
      }

      if (res && res.user) {
        setStoredAuth(res.token, res.user);
        onLoginSuccess(res.user);
      } else {
        throw new Error('Authentication response was invalid.');
      }
    } catch (err) {
      setError(err.message || 'Authentication failed. Please verify your credentials and ensure MongoDB is running.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={{
      minHeight: '100vh',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: '24px 16px',
      position: 'relative',
      zIndex: 1,
    }}>
      <div style={{
        width: '100%',
        maxWidth: '460px',
        background: 'var(--panel)',
        border: '1px solid var(--line)',
        borderRadius: '24px',
        padding: '36px 32px',
        boxShadow: 'var(--shadow)',
        backdropFilter: 'blur(20px)',
      }}>
        {/* Brand & Heading */}
        <div style={{ textAlign: 'center', marginBottom: '28px' }}>
          <div style={{
            width: '56px',
            height: '56px',
            borderRadius: '18px',
            background: 'linear-gradient(140deg, #9a56ff, #ff7ac8)',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: '30px',
            marginBottom: '14px',
            boxShadow: '0 6px 20px rgba(154, 86, 255, 0.4)',
          }}>
            🧬
          </div>
          <h1 style={{
            margin: '0 0 6px 0',
            fontSize: '28px',
            fontWeight: 800,
            letterSpacing: '-0.5px',
            background: 'linear-gradient(90deg, #c48aff, #ff8ad8)',
            WebkitBackgroundClip: 'text',
            WebkitTextFillColor: 'transparent',
          }}>
            OncoPath
          </h1>
          <div style={{
            color: 'var(--muted)',
            fontSize: '13px',
            fontWeight: 500,
            letterSpacing: '0.2px',
          }}>
            Explainable Drug Sensitivity Prediction
          </div>
        </div>

        {/* Tab Toggle */}
        <div style={{
          display: 'grid',
          gridTemplateColumns: '1fr 1fr',
          background: 'var(--panel2)',
          padding: '4px',
          borderRadius: '14px',
          marginBottom: '24px',
          border: '1px solid var(--line)',
        }}>
          <button
            type="button"
            onClick={() => { setIsRegister(false); setError(''); }}
            style={{
              padding: '10px 14px',
              border: 0,
              borderRadius: '10px',
              fontSize: '13px',
              fontWeight: 650,
              cursor: 'pointer',
              transition: 'all 0.2s ease',
              background: !isRegister ? 'linear-gradient(100deg, #9955f4, #e0509f)' : 'transparent',
              color: !isRegister ? '#ffffff' : 'var(--muted)',
              boxShadow: !isRegister ? '0 4px 14px rgba(153, 85, 244, 0.35)' : 'none',
            }}
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => { setIsRegister(true); setError(''); }}
            style={{
              padding: '10px 14px',
              border: 0,
              borderRadius: '10px',
              fontSize: '13px',
              fontWeight: 650,
              cursor: 'pointer',
              transition: 'all 0.2s ease',
              background: isRegister ? 'linear-gradient(100deg, #9955f4, #e0509f)' : 'transparent',
              color: isRegister ? '#ffffff' : 'var(--muted)',
              boxShadow: isRegister ? '0 4px 14px rgba(153, 85, 244, 0.35)' : 'none',
            }}
          >
            Create Account
          </button>
        </div>

        {/* Error Alert */}
        {error && (
          <div style={{
            background: 'rgba(255, 93, 115, 0.12)',
            border: '1px solid rgba(255, 93, 115, 0.4)',
            borderRadius: '12px',
            padding: '12px 14px',
            color: 'var(--red)',
            fontSize: '12px',
            marginBottom: '20px',
            display: 'flex',
            alignItems: 'flex-start',
            gap: '8px',
            lineHeight: 1.5,
          }}>
            <span style={{ fontSize: '15px', flexShrink: 0 }}>⚠️</span>
            <span>{error}</span>
          </div>
        )}

        {/* Form */}
        <form onSubmit={handleSubmit}>
          {isRegister && (
            <div style={{ marginBottom: '16px' }}>
              <label style={{ display: 'block', fontSize: '11px', fontWeight: 600, color: 'var(--muted)', marginBottom: '6px', letterSpacing: '0.5px' }}>
                FULL NAME & TITLE
              </label>
              <input
                type="text"
                className="ctrl-input"
                placeholder="e.g. Dr. Jane Doe"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required={isRegister}
                style={{ width: '100%' }}
                autoComplete="name"
              />
            </div>
          )}

          <div style={{ marginBottom: '16px' }}>
            <label style={{ display: 'block', fontSize: '11px', fontWeight: 600, color: 'var(--muted)', marginBottom: '6px', letterSpacing: '0.5px' }}>
              EMAIL ADDRESS
            </label>
            <input
              type="email"
              className="ctrl-input"
              placeholder="e.g. researcher@institution.org"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              style={{ width: '100%' }}
              autoComplete="email"
            />
          </div>

          <div style={{ marginBottom: isRegister ? '16px' : '22px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
              <label style={{ fontSize: '11px', fontWeight: 600, color: 'var(--muted)', letterSpacing: '0.5px' }}>
                PASSWORD
              </label>
              <button
                type="button"
                onClick={() => setShowPassword(p => !p)}
                style={{
                  background: 'none',
                  border: 0,
                  color: 'var(--cyan)',
                  fontSize: '11px',
                  cursor: 'pointer',
                  padding: 0,
                }}
              >
                {showPassword ? 'Hide password' : 'Show password'}
              </button>
            </div>
            <div style={{ position: 'relative' }}>
              <input
                type={showPassword ? 'text' : 'password'}
                className="ctrl-input"
                placeholder={isRegister ? 'Minimum 6 characters' : 'Enter your password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                style={{ width: '100%', paddingRight: '40px' }}
                autoComplete={isRegister ? 'new-password' : 'current-password'}
              />
              <span
                onClick={() => setShowPassword(p => !p)}
                style={{
                  position: 'absolute',
                  right: '12px',
                  top: '50%',
                  transform: 'translateY(-50%)',
                  cursor: 'pointer',
                  fontSize: '14px',
                  opacity: 0.65,
                }}
                title={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? '👁️' : '🔒'}
              </span>
            </div>
          </div>

          {isRegister && (
            <div style={{ marginBottom: '22px' }}>
              <label style={{ display: 'block', fontSize: '11px', fontWeight: 600, color: 'var(--muted)', marginBottom: '6px', letterSpacing: '0.5px' }}>
                CONFIRM PASSWORD
              </label>
              <input
                type={showPassword ? 'text' : 'password'}
                className="ctrl-input"
                placeholder="Re-enter your password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                required={isRegister}
                style={{ width: '100%' }}
                autoComplete="new-password"
              />
            </div>
          )}

          <button
            type="submit"
            className="btn"
            disabled={loading}
            style={{
              width: '100%',
              padding: '13px',
              fontSize: '14px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '8px',
            }}
          >
            {loading ? (
              <>⏳ {isRegister ? 'Creating Account…' : 'Signing In…'}</>
            ) : (
              <>{isRegister ? 'Register & Enter Platform →' : 'Sign In to Platform →'}</>
            )}
          </button>
        </form>

        {/* Footer info / toggle */}
        <div style={{ marginTop: '24px', textAlign: 'center', fontSize: '12px', color: 'var(--muted)' }}>
          {isRegister ? (
            <span>
              Already registered?{' '}
              <button
                type="button"
                onClick={toggleMode}
                style={{ background: 'none', border: 0, color: 'var(--cyan)', fontWeight: 650, cursor: 'pointer', padding: 0 }}
              >
                Sign in here
              </button>
            </span>
          ) : (
            <span>
              New oncology or genomics researcher?{' '}
              <button
                type="button"
                onClick={toggleMode}
                style={{ background: 'none', border: 0, color: 'var(--cyan)', fontWeight: 650, cursor: 'pointer', padding: 0 }}
              >
                Create an account
              </button>
            </span>
          )}
        </div>

        {/* Academic / Research Notice */}
        <div style={{
          marginTop: '22px',
          padding: '10px 12px',
          borderRadius: '10px',
          background: 'var(--panel2)',
          border: '1px solid var(--line)',
          fontSize: '10px',
          color: 'var(--muted)',
          textAlign: 'center',
          lineHeight: 1.5,
        }}>
          <b>Academic Demonstration & Research Edition</b><br />
          Built on the PathDSP deep learning framework (Tang & Gottlieb, 2021). Not for clinical diagnostic use.
        </div>
      </div>
    </div>
  );
}
