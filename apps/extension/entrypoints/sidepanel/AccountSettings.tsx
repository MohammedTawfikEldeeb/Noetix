import { useEffect, useState } from 'react';
import { Check, ExternalLink, Link2, LogOut, Mail, RefreshCw, Settings2, ShieldAlert, X } from 'lucide-react';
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
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const providers = new Set((session.user.identities ?? []).map((identity) => identity.provider));
  const googleLinked = providers.has('google');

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

  async function unlink(provider: 'google') {
    await withBusy(async () => {
      const identity = session.user.identities?.find((candidate) => candidate.provider === provider);
      if (!identity) throw new Error(`No ${provider} identity is linked to this account.`);
      const result = await supabase.auth.unlinkIdentity(identity);
      if (result.error) throw result.error;
      setNotice('Google identity disconnected.');
    });
  }

  async function link(provider: 'google') {
    await withBusy(async () => { await oauthWithProvider(provider, { link: true }); });
  }

  async function deleteAccount() {
    const confirmation = window.prompt('This permanently deletes your account and saved Noetix data. Type DELETE to continue.');
    if (confirmation !== 'DELETE') return;
    await withBusy(async () => {
      const response = await authenticatedFetch(apiBase, '/auth/account', {
        method: 'DELETE',
        body: JSON.stringify({ confirmation: 'DELETE' }),
      });
      if (!response.ok) throw new Error(await readError(response));
      await supabase.auth.signOut();
      onClose();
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
        <section className="settings-section"><h3>Signed in</h3><p className="settings-identity">{session.user.email || session.user.id}</p><div className="settings-provider-list">
          {session.user.email && <div className="settings-row"><span><Mail size={14}/>{session.user.email}</span><Check size={13}/></div>}
          <div className="settings-row"><span><Link2 size={14}/>Google{googleLinked && <Check size={13}/>}</span><button onClick={() => void (googleLinked ? unlink('google') : link('google'))} disabled={busy}>{googleLinked ? 'Disconnect' : 'Connect'}</button></div>
        </div>
        <p className="settings-help">You can link your Google account to keep one shared library across devices.</p></section>

        <section className="settings-section"><h3>Notion</h3>{notion.connected ? <>
          <div className="settings-connected"><span><Check size={13}/>Connected to {notion.workspace_name || 'Notion'}</span><button className="text-danger" disabled={busy} onClick={() => void withBusy(async () => { const response = await authenticatedFetch(apiBase, '/integrations/notion', { method: 'DELETE' }); if (!response.ok) throw new Error(await readError(response)); setNotion({ connected: false }); setPages([]); })}>Disconnect</button></div>
          <p className="settings-help">Choose the page where new exports should be created.</p>
          <div className="notion-page-list">{pages.length ? pages.map((page) => <button className={notion.target_page_id === page.id ? 'notion-page selected' : 'notion-page'} key={page.id} onClick={() => void selectPage(page)} disabled={busy}><span>{page.title}</span>{notion.target_page_id === page.id ? <Check size={14}/> : <ExternalLink size={12}/>}</button>) : <p className="settings-help">No accessible pages found. Share a page with Noetix in Notion and refresh.</p>}</div>
          <button className="settings-secondary" onClick={() => void withBusy(loadNotion)} disabled={busy}><RefreshCw size={13}/>Refresh pages</button>
        </> : <><p className="settings-help">Connect your own Notion workspace. Your token stays encrypted in the Noetix backend.</p><button className="settings-primary" onClick={() => void connectNotion()} disabled={busy}><ExternalLink size={14}/>Connect Notion</button></>}</section>

        <section className="settings-section danger-zone"><h3><ShieldAlert size={14}/>Account deletion</h3><p className="settings-help">Deleting your account removes your Noetix library and disconnects saved integrations. Reauthenticate if your sign-in was more than five minutes ago.</p>{googleLinked && <button className="settings-secondary" onClick={() => void withBusy(async () => { await oauthWithProvider('google'); setNotice('Google sign-in refreshed. You can now delete your account.'); })} disabled={busy}>Reauthenticate with Google</button>}<button className="settings-delete" onClick={() => void deleteAccount()} disabled={busy}>Delete my account</button></section>
        <button className="settings-signout" onClick={() => void signOut()} disabled={busy}><LogOut size={14}/>Sign out</button>
        {notice && <p className="settings-notice" role="status">{notice}</p>}{error && <p className="settings-error" role="alert">{error}</p>}
      </div>
    </section>
  </div>;
}
