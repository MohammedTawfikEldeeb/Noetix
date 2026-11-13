import { useEffect, useState, type FormEvent } from 'react';
import { Apple, Check, ExternalLink, Link2, LogOut, Phone, RefreshCw, Settings2, ShieldAlert, X } from 'lucide-react';
import type { Session } from '@supabase/supabase-js';
import { authenticatedFetch, oauthWithProvider, supabase } from './auth';

type NotionState = { connected: boolean; workspace_name?: string; target_page_id?: string | null; target_page_name?: string | null };
type NotionPage = { id: string; title: string; url?: string };

async function readError(response: Response) {
  const body = await response.json().catch(() => null) as { detail?: string } | null;
  return body?.detail || `Request failed (${response.status}).`;
}

export function AccountSettings({ apiBase, session, onClose }: { apiBase: string; session: Session; onClose: () => void }) {
  const [notion, setNotion] = useState<NotionState>({ connected: false });
  const [pages, setPages] = useState<NotionPage[]>([]);
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [phoneStage, setPhoneStage] = useState<'idle' | 'code'>('idle');
  const [reauthCode, setReauthCode] = useState('');
  const [reauthPhoneStage, setReauthPhoneStage] = useState<'idle' | 'code'>('idle');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const providers = new Set((session.user.identities ?? []).map((identity) => identity.provider));
  const phoneNumber = session.user.phone || String(session.user.identities?.find((identity) => identity.provider === 'phone')?.identity_data?.phone || '');
  const appleLinked = providers.has('apple');
  const googleLinked = providers.has('google');
  const phoneLinked = Boolean(session.user.phone || providers.has('phone'));

  async function loadNotion() {
    try {
      const response = await authenticatedFetch(apiBase, '/integrations/notion');
      if (!response.ok) throw new Error(await readError(response));
      const state = await response.json() as NotionState;
      setNotion(state);
      if (state.connected) {
        const pagesResponse = await authenticatedFetch(apiBase, '/integrations/notion/pages');
        if (pagesResponse.ok) setPages((await pagesResponse.json() as { items: NotionPage[] }).items);
      } else setPages([]);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not load integration settings.'); }
  }

  useEffect(() => { void loadNotion(); }, [apiBase]);

  async function withBusy(action: () => Promise<void>) {
    setBusy(true); setError(''); setNotice('');
    try { await action(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'The request failed.'); }
    finally { setBusy(false); }
  }

  async function connectNotion() {
    await withBusy(async () => {
      const response = await authenticatedFetch(apiBase, '/integrations/notion/connect', { method: 'POST' });
      if (!response.ok) throw new Error(await readError(response));
      const result = await response.json() as { authorize_url: string };
      await chrome.tabs.create({ url: result.authorize_url });
      setNotice('Finish the Notion authorization in the tab that opened, then refresh this panel.');
    });
  }

  async function selectPage(page: NotionPage) {
    await withBusy(async () => {
      const response = await authenticatedFetch(apiBase, '/integrations/notion/target', {
        method: 'PUT', body: JSON.stringify({ page_id: page.id }),
      });
      if (!response.ok) throw new Error(await readError(response));
      const result = await response.json() as { target_page_id: string; target_page_name: string };
      setNotion((current) => ({ ...current, connected: true, target_page_id: result.target_page_id, target_page_name: result.target_page_name }));
      setNotice(`Notion exports will be saved under “${result.target_page_name}”.`);
    });
  }

  async function unlink(provider: 'google' | 'apple') {
    await withBusy(async () => {
      const identity = session.user.identities?.find((candidate) => candidate.provider === provider);
      if (!identity) throw new Error(`No ${provider} identity is linked to this account.`);
      const result = await supabase.auth.unlinkIdentity(identity);
      if (result.error) throw result.error;
      setNotice(`${provider === 'google' ? 'Google' : 'Apple'} identity disconnected.`);
    });
  }

  async function link(provider: 'google' | 'apple') {
    await withBusy(async () => { await oauthWithProvider(provider, { link: true }); });
  }

  async function sendPhoneLink() {
    await withBusy(async () => {
      const response = await authenticatedFetch(apiBase, '/auth/phone/link', {
        method: 'POST', body: JSON.stringify({ phone }),
      });
      if (!response.ok) throw new Error(await readError(response));
      setPhoneStage('code');
      setNotice('A verification code has been sent to your phone.');
    });
  }

  async function verifyPhoneLink(event: FormEvent) {
    event.preventDefault();
    await withBusy(async () => {
      const response = await authenticatedFetch(apiBase, '/auth/phone/link/verify', {
        method: 'POST', body: JSON.stringify({ phone, token: code }),
      });
      if (!response.ok) throw new Error(await readError(response));
      const tokens = await response.json() as { access_token?: string; refresh_token?: string };
      if (tokens.access_token && tokens.refresh_token) {
        const saved = await supabase.auth.setSession({ access_token: tokens.access_token, refresh_token: tokens.refresh_token });
        if (saved.error) throw saved.error;
      }
      setPhoneStage('idle'); setCode(''); setPhone('');
      setNotice('Phone number linked to this account.');
    });
  }

  async function deleteAccount() {
    const confirmation = window.prompt('This permanently deletes your account and saved Noetix data. Type DELETE to continue.');
    if (confirmation !== 'DELETE') return;
    await withBusy(async () => {
      const response = await authenticatedFetch(apiBase, '/auth/account', {
        method: 'DELETE',
        body: JSON.stringify({ confirmation: 'DELETE', apple_access_token: appleLinked ? session.provider_token : undefined }),
      });
      if (!response.ok) throw new Error(await readError(response));
      await supabase.auth.signOut();
      onClose();
    });
  }

  async function sendPhoneReauth() {
    await withBusy(async () => {
      const response = await fetch(`${apiBase}/auth/phone/otp`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: phoneNumber }),
      });
      if (!response.ok) throw new Error(await readError(response));
      setReauthPhoneStage('code');
      setNotice('A fresh sign-in code has been sent.');
    });
  }

  async function verifyPhoneReauth(event: FormEvent) {
    event.preventDefault();
    await withBusy(async () => {
      const response = await fetch(`${apiBase}/auth/phone/verify`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: phoneNumber, token: reauthCode }),
      });
      if (!response.ok) throw new Error(await readError(response));
      const tokens = await response.json() as { access_token?: string; refresh_token?: string };
      if (!tokens.access_token || !tokens.refresh_token) throw new Error('Supabase did not return a complete session.');
      const result = await supabase.auth.setSession({ access_token: tokens.access_token, refresh_token: tokens.refresh_token });
      if (result.error) throw result.error;
      setReauthPhoneStage('idle'); setReauthCode('');
      setNotice('Phone sign-in refreshed. You can now delete your account.');
    });
  }

  async function signOut() {
    await withBusy(async () => {
      try {
        await authenticatedFetch(apiBase, '/auth/logout', { method: 'POST' });
      } finally {
        await supabase.auth.signOut();
        onClose();
      }
    });
  }

  return <div className="settings-backdrop" role="presentation" onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="settings-panel" role="dialog" aria-modal="true" aria-labelledby="settings-heading">
      <header className="settings-header"><div><span className="settings-kicker">NOETIX SETTINGS</span><h2 id="settings-heading"><Settings2 size={16}/>Account and connections</h2></div><button className="icon-button" aria-label="Close settings" onClick={onClose}><X size={17}/></button></header>
      <div className="settings-scroll">
        <section className="settings-section"><h3>Signed in</h3><p className="settings-identity">{session.user.email || session.user.phone || session.user.id}</p><div className="settings-provider-list">
          {(['google', 'apple'] as const).map((provider) => {
            const linked = provider === 'google' ? googleLinked : appleLinked;
            const Icon = provider === 'apple' ? Apple : Link2;
            return <div className="settings-row" key={provider}><span><Icon size={14}/>{provider === 'google' ? 'Google' : 'Apple'}{linked && <Check size={13}/>}</span><button onClick={() => void (linked ? unlink(provider) : link(provider))} disabled={busy}>{linked ? 'Disconnect' : 'Connect'}</button></div>;
          })}
          <div className="settings-row"><span><Phone size={14}/>{phoneLinked ? session.user.phone || 'Phone linked' : 'Phone number'}</span>{!phoneLinked && <span className="settings-add-label">Add below</span>}</div>
        </div>
        {!phoneLinked && phoneStage === 'idle' && <form className="settings-inline-form" onSubmit={(event) => { event.preventDefault(); void sendPhoneLink(); }}><input type="tel" autoComplete="tel" placeholder="+1 555 123 4567" value={phone} onChange={(event) => setPhone(event.target.value)} required/><button disabled={busy || !phone.trim()}>Send code</button></form>}
        {!phoneLinked && phoneStage === 'code' && <form className="settings-inline-form" onSubmit={(event) => void verifyPhoneLink(event)}><input inputMode="numeric" autoComplete="one-time-code" placeholder="SMS code" value={code} onChange={(event) => setCode(event.target.value)} required/><button disabled={busy || code.length < 4}>Verify</button></form>}
        <p className="settings-help">You can link more than one sign-in method to keep one account and library.</p></section>

        <section className="settings-section"><h3>Notion</h3>{notion.connected ? <>
          <div className="settings-connected"><span><Check size={13}/>Connected to {notion.workspace_name || 'Notion'}</span><button className="text-danger" disabled={busy} onClick={() => void withBusy(async () => { const response = await authenticatedFetch(apiBase, '/integrations/notion', { method: 'DELETE' }); if (!response.ok) throw new Error(await readError(response)); setNotion({ connected: false }); setPages([]); })}>Disconnect</button></div>
          <p className="settings-help">Choose the page where new exports should be created.</p>
          <div className="notion-page-list">{pages.length ? pages.map((page) => <button className={notion.target_page_id === page.id ? 'notion-page selected' : 'notion-page'} key={page.id} onClick={() => void selectPage(page)} disabled={busy}><span>{page.title}</span>{notion.target_page_id === page.id ? <Check size={14}/> : <ExternalLink size={12}/>}</button>) : <p className="settings-help">No accessible pages found. Share a page with Noetix in Notion and refresh.</p>}</div>
          <button className="settings-secondary" onClick={() => void withBusy(loadNotion)} disabled={busy}><RefreshCw size={13}/>Refresh pages</button>
        </> : <><p className="settings-help">Connect your own Notion workspace. Your token stays encrypted in the Noetix backend.</p><button className="settings-primary" onClick={() => void connectNotion()} disabled={busy}><ExternalLink size={14}/>Connect Notion</button></>}</section>

        <section className="settings-section danger-zone"><h3><ShieldAlert size={14}/>Account deletion</h3><p className="settings-help">Deleting your account removes your Noetix library and disconnects saved integrations. Reauthenticate if your sign-in was more than five minutes ago.</p>{appleLinked && <button className="settings-secondary" onClick={() => void withBusy(async () => { await oauthWithProvider('apple'); setNotice('Apple sign-in refreshed. You can now delete your account.'); })} disabled={busy}>Reauthenticate with Apple</button>}{!appleLinked && googleLinked && <button className="settings-secondary" onClick={() => void withBusy(async () => { await oauthWithProvider('google'); setNotice('Google sign-in refreshed. You can now delete your account.'); })} disabled={busy}>Reauthenticate with Google</button>}{!appleLinked && !googleLinked && phoneLinked && reauthPhoneStage === 'idle' && <button className="settings-secondary" onClick={() => void sendPhoneReauth()} disabled={busy}>Send phone reauthentication code</button>}{reauthPhoneStage === 'code' && <form className="settings-inline-form" onSubmit={(event) => void verifyPhoneReauth(event)}><input inputMode="numeric" autoComplete="one-time-code" placeholder="SMS code" value={reauthCode} onChange={(event) => setReauthCode(event.target.value)} required/><button disabled={busy || reauthCode.length < 4}>Verify</button></form>}<button className="settings-delete" onClick={() => void deleteAccount()} disabled={busy}>Delete my account</button></section>
        <button className="settings-signout" onClick={() => void signOut()} disabled={busy}><LogOut size={14}/>Sign out</button>
        {notice && <p className="settings-notice" role="status">{notice}</p>}{error && <p className="settings-error" role="alert">{error}</p>}
      </div>
    </section>
  </div>;
}
