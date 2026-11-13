import { useState } from 'react';
import { Apple, Phone, ShieldCheck } from 'lucide-react';
import { authenticatedFetch, ensureOriginPermission, getApiBase, oauthWithProvider, supabase, supabaseConfigured, supabaseUrl } from './auth';

type ErrorShape = { detail?: string; message?: string };

async function responseError(response: Response) {
  const result = await response.json().catch(() => null) as ErrorShape | null;
  return result?.detail || result?.message || `Request failed (${response.status}).`;
}

export function AuthPanel() {
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  async function signInWithPhone() {
    setBusy(true); setError(''); setNotice('');
    try {
      const apiBase = await getApiBase();
      await ensureOriginPermission(apiBase);
      if (supabaseUrl) await ensureOriginPermission(supabaseUrl);
      const response = await fetch(`${apiBase}/auth/phone/otp`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone }),
      });
      if (!response.ok) throw new Error(await responseError(response));
      setOtpSent(true);
      setNotice('A verification code has been sent by SMS.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not send a verification code.'); }
    finally { setBusy(false); }
  }

  async function verifyPhone() {
    setBusy(true); setError('');
    try {
      const apiBase = await getApiBase();
      const response = await fetch(`${apiBase}/auth/phone/verify`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone, token: code }),
      });
      if (!response.ok) throw new Error(await responseError(response));
      const tokens = await response.json() as { access_token?: string; refresh_token?: string };
      if (!tokens.access_token || !tokens.refresh_token) throw new Error('Supabase did not return a complete session.');
      const result = await supabase.auth.setSession({ access_token: tokens.access_token, refresh_token: tokens.refresh_token });
      if (result.error) throw result.error;
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Phone verification failed.'); }
    finally { setBusy(false); }
  }

  async function social(provider: 'google' | 'apple') {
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
      <div className="auth-heading"><span>ACCOUNT</span><h1>Sign in to Noetix</h1><p>Your saved transcripts, summaries, notes, and video chats sync to your account.</p></div>
      {!supabaseConfigured && <div className="auth-alert">Set <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_PUBLISHABLE_KEY</code> in <code>apps/extension/.env</code>, then rebuild.</div>}
      <button className="auth-provider" onClick={() => void social('google')} disabled={busy || !supabaseConfigured}>
        <span className="google-mark">G</span>Continue with Google
      </button>
      <button className="auth-provider" onClick={() => void social('apple')} disabled={busy || !supabaseConfigured}>
        <Apple size={17} fill="currentColor"/>Continue with Apple
      </button>
      <div className="auth-divider"><span/>or use your phone<span/></div>
      {!otpSent ? <form onSubmit={(event) => { event.preventDefault(); void signInWithPhone(); }}>
        <label className="auth-label" htmlFor="sign-in-phone">Phone number</label>
        <div className="auth-input-wrap"><Phone size={15}/><input id="sign-in-phone" type="tel" autoComplete="tel" placeholder="+1 555 123 4567" value={phone} onChange={(event) => setPhone(event.target.value)} required/></div>
        <small className="auth-help">Use international format, including your country code.</small>
        <button className="auth-primary" type="submit" disabled={busy || !phone.trim()}>{busy ? 'Sending code…' : 'Send SMS code'}</button>
      </form> : <form onSubmit={(event) => { event.preventDefault(); void verifyPhone(); }}>
        <label className="auth-label" htmlFor="sign-in-code">SMS verification code</label>
        <input className="auth-input" id="sign-in-code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{4,10}" maxLength={10} placeholder="123456" value={code} onChange={(event) => setCode(event.target.value)} required/>
        <button className="auth-primary" type="submit" disabled={busy || code.length < 4}>{busy ? 'Verifying…' : 'Verify and sign in'}</button>
        <button className="auth-text-button" type="button" onClick={() => { setOtpSent(false); setCode(''); setNotice(''); }}>Use another number</button>
      </form>}
      {notice && <div className="auth-notice" role="status">{notice}</div>}
      {error && <div className="auth-error" role="alert">{error}</div>}
      <button className="auth-text-button" type="button" onClick={() => void configureApi()}>Configure API address</button>
      <p className="auth-legal">By continuing, you agree to use Noetix with an account you control. Your content stays private to your account.</p>
    </section>
  </main>;
}
