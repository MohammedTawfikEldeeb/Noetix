import { useState } from 'react';
import { Lock, Mail, ShieldCheck } from 'lucide-react';
import {
  authenticatedFetch,
  ensureOriginPermission,
  getApiBase,
  oauthWithProvider,
  supabase,
  supabaseConfigured,
  supabaseUrl,
} from '../services/auth.service';

type ErrorShape = { detail?: string; message?: string };

async function responseError(response: Response) {
  const result = (await response.json().catch(() => null)) as ErrorShape | null;
  return result?.detail || result?.message || `Request failed (${response.status}).`;
}

export function AuthPanel() {
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  async function handleEmailAuth() {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const apiBase = await getApiBase();
      await ensureOriginPermission(apiBase);
      if (supabaseUrl) await ensureOriginPermission(supabaseUrl);

      if (mode === 'signup') {
        const { data, error: signUpError } = await supabase.auth.signUp({
          email: email.trim(),
          password,
        });
        if (signUpError) throw signUpError;
        if (!data.session) {
          setNotice('Account created! Please check your email to confirm before signing in.');
          return;
        }
      } else {
        const { error: signInError } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        });
        if (signInError) throw signInError;
      }

      const response = await authenticatedFetch(apiBase, '/auth/session', { method: 'POST' });
      if (!response.ok) throw new Error(await responseError(response));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : `${mode === 'signup' ? 'Sign-up' : 'Sign-in'} failed.`);
    } finally {
      setBusy(false);
    }
  }

  async function handleGoogleAuth() {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const session = await oauthWithProvider('google');
      if (!session) return;
      const apiBase = await getApiBase();
      const response = await authenticatedFetch(apiBase, '/auth/session', { method: 'POST' });
      if (!response.ok) throw new Error(await responseError(response));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Google sign-in could not finish.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-shell">
      <div className="auth-card">
        <div className="auth-header">
          <p className="auth-badge">
            <ShieldCheck size={14} />
            <span>Secure account sync</span>
          </p>
          <h2 className="auth-title">{mode === 'signup' ? 'Create your account' : 'Welcome back'}</h2>
          <p className="auth-subtitle">
            {mode === 'signup'
              ? 'Save your notes, summaries, and chat history across devices.'
              : 'Sign in to access your notes, summaries, and preferences.'}
          </p>
        </div>

        <button type="button" className="auth-social-button" onClick={handleGoogleAuth} disabled={busy || !supabaseConfigured}>
          <span className="google-glyph" aria-hidden="true">G</span>
          <span>{busy ? 'Signing in…' : 'Continue with Google'}</span>
        </button>

        <div className="auth-divider"><span>or with email</span></div>

        <form onSubmit={(e) => { e.preventDefault(); void handleEmailAuth(); }} className="auth-form">
          <label className="auth-field">
            <span className="field-label">Email</span>
            <div className="input-wrap">
              <Mail size={16} />
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@domain.com"
                autoComplete="email"
                disabled={busy}
              />
            </div>
          </label>

          <label className="auth-field">
            <span className="field-label">Password</span>
            <div className="input-wrap">
              <Lock size={16} />
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                minLength={6}
                disabled={busy}
              />
            </div>
          </label>

          {notice && <p className="auth-notice">{notice}</p>}
          {error && <p className="auth-error">{error}</p>}

          <button type="submit" className="auth-submit-button" disabled={busy}>
            {busy ? 'Please wait…' : mode === 'signup' ? 'Create Account' : 'Sign In'}
          </button>
        </form>

        <div className="auth-footer">
          {mode === 'signup' ? (
            <p>
              Already have an account?{' '}
              <button type="button" className="auth-toggle-link" onClick={() => { setMode('signin'); setError(''); setNotice(''); }}>
                Sign in
              </button>
            </p>
          ) : (
            <p>
              Need an account?{' '}
              <button type="button" className="auth-toggle-link" onClick={() => { setMode('signup'); setError(''); setNotice(''); }}>
                Sign up
              </button>
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
