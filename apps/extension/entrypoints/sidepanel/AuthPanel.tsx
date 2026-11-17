import { useState } from 'react';
import { Lock, Mail, ShieldCheck } from 'lucide-react';
import { authenticatedFetch, ensureOriginPermission, getApiBase, oauthWithProvider, supabase, supabaseConfigured, supabaseUrl } from './auth';

type ErrorShape = { detail?: string; message?: string };

async function responseError(response: Response) {
  const result = await response.json().catch(() => null) as ErrorShape | null;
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
    setBusy(true); setError(''); setNotice('');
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

  async function social(provider: 'google') {
    setBusy(true); setError(''); setNotice('');
    try {
      await oauthWithProvider(provider);
      const response = await authenticatedFetch(await getApiBase(), '/auth/session', { method: 'POST' });
      if (!response.ok) throw new Error(await responseError(response));
    }
    catch (cause) { setError(cause instanceof Error ? cause.message : `${provider} sign-in failed.`); }
    finally { setBusy(false); }
  }

  async function configureApi() {
    const current = await getApiBase();
    const value = window.prompt('Noetix API base URL, including /api/v1', current);
    if (!value) return;
    try {
      const parsed = new URL(value);
      if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(parsed.hostname))) throw new Error('Use HTTPS for remote API servers.');
      if (parsed.protocol === 'https:') {
        const granted = await chrome.permissions.request({ origins: [`${parsed.origin}/*`] });
        if (!granted) throw new Error(`Allow access to ${parsed.host} in the extension permission prompt.`);
      }
      const normalized = value.replace(/\/+$/, '');
      await chrome.storage.local.set({ apiBase: normalized });
      setNotice('API address saved.');
      setError('');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Enter a valid API URL.'); }
  }

  return <main className="auth-shell">
    <div className="auth-brand"><span className="mark"><ShieldCheck size={18}/></span><div><strong>Noetix</strong><small>Your YouTube learning library</small></div></div>
    <section className="auth-card">
      <div className="auth-heading"><span>ACCOUNT</span><h1>{mode === 'signin' ? 'Sign in to Noetix' : 'Create your account'}</h1><p>Your saved transcripts, summaries, notes, and video chats sync to your account.</p></div>
      {!supabaseConfigured && <div className="auth-alert">Set <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_PUBLISHABLE_KEY</code> in <code>apps/extension/.env</code>, then rebuild.</div>}
      <button className="auth-provider" onClick={() => void social('google')} disabled={busy || !supabaseConfigured}>
        <span className="google-mark">G</span>Continue with Google
      </button>
      <div className="auth-divider"><span/>or with email<span/></div>
      <form onSubmit={(event) => { event.preventDefault(); void handleEmailAuth(); }}>
        <label className="auth-label" htmlFor="sign-in-email">Email address</label>
        <div className="auth-input-wrap"><Mail size={15}/><input id="sign-in-email" type="email" autoComplete="email" placeholder="you@example.com" value={email} onChange={(event) => setEmail(event.target.value)} required/></div>
        <label className="auth-label" htmlFor="sign-in-password" style={{ marginTop: 8 }}>Password</label>
        <div className="auth-input-wrap"><Lock size={15}/><input id="sign-in-password" type="password" autoComplete={mode === 'signin' ? 'current-password' : 'new-password'} placeholder="••••••••" value={password} onChange={(event) => setPassword(event.target.value)} required minLength={6}/></div>
        <button className="auth-primary" type="submit" disabled={busy || !email.trim() || password.length < 6}>
          {busy ? (mode === 'signin' ? 'Signing in…' : 'Creating account…') : (mode === 'signin' ? 'Sign in with Email' : 'Create account')}
        </button>
        <button className="auth-text-button" type="button" onClick={() => { setMode(mode === 'signin' ? 'signup' : 'signin'); setError(''); setNotice(''); }}>
          {mode === 'signin' ? "Don't have an account? Sign up" : 'Already have an account? Sign in'}
        </button>
      </form>
      {notice && <div className="auth-notice" role="status">{notice}</div>}
      {error && <div className="auth-error" role="alert">{error}</div>}
      <button className="auth-text-button" type="button" onClick={() => void configureApi()}>Configure API address</button>
      <p className="auth-legal">By continuing, you agree to use Noetix with an account you control. Your content stays private to your account.</p>
    </section>
  </main>;
}
