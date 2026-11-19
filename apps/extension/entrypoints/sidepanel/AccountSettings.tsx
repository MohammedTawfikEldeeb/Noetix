import { useEffect, useState } from 'react';
import { Check, ExternalLink, Languages, LogOut, RefreshCw, Settings2, X } from 'lucide-react';
import { authenticatedFetch, supabase } from './auth';
import { getAuthMeProfile, getCachedProfileSync, updateCachedNotionTarget } from './preferences';

type NotionState = { connected: boolean; workspace_name?: string; target_page_id?: string | null; target_page_name?: string | null };
type NotionPage = { id: string; title: string; url?: string };
const webAppUrl = ((import.meta.env.VITE_NOETIX_WEB_URL as string | undefined) || 'https://noetix.app').replace(/\/$/, '');

const outputLanguages = [
  { value: 'auto', label: 'Match the video' },
  { value: 'en', label: 'English' },
  { value: 'ar', label: 'العربية' },
  { value: 'es', label: 'Español' },
  { value: 'fr', label: 'Français' },
  { value: 'de', label: 'Deutsch' },
  { value: 'pt', label: 'Português' },
  { value: 'hi', label: 'हिन्दी' },
  { value: 'ja', label: '日本語' },
  { value: 'ko', label: '한국어' },
  { value: 'zh', label: '中文' },
];

async function readError(response: Response) {
  const body = await response.json().catch(() => null) as { detail?: string } | null;
  return body?.detail || `Request failed (${response.status}).`;
}

export function AccountSettings({
  apiBase,
  userId,
  initialOutputLanguage,
  onClose,
  onOutputLanguageChange,
}: {
  apiBase: string;
  userId?: string;
  initialOutputLanguage: string;
  onClose: () => void;
  onOutputLanguageChange: (language: string) => void;
}) {
  const cachedProfile = userId ? getCachedProfileSync(userId) : null;
  const initialNotion = cachedProfile?.integrations?.notion;

  const [notion, setNotion] = useState<NotionState>(() => ({
    connected: Boolean(initialNotion?.connected),
    workspace_name: initialNotion?.workspace_name || undefined,
    target_page_id: initialNotion?.target_page_id || null,
    target_page_name: initialNotion?.target_page_name || null,
  }));
  const [pages, setPages] = useState<NotionPage[]>(() => initialNotion?.pages || []);
  const [outputLanguage, setOutputLanguage] = useState(initialOutputLanguage);
  const [loading, setLoading] = useState(() => !cachedProfile);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  async function loadNotion(force = false) {
    if (!userId) return;
    try {
      const profile = await getAuthMeProfile(apiBase, userId, force);
      const notionData = profile.integrations?.notion;
      setNotion({
        connected: Boolean(notionData?.connected),
        workspace_name: notionData?.workspace_name || undefined,
        target_page_id: notionData?.target_page_id || null,
        target_page_name: notionData?.target_page_name || null,
      });
      setPages(notionData?.pages || []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load settings.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let cancelled = false;

    // Immediately hydrate from chrome.storage.local if available to prevent flash of loading
    if (userId && !cachedProfile) {
      const storageKey = `noetix.authMeProfile.v1.${encodeURIComponent(userId)}`;
      void chrome.storage.local.get(storageKey).then((stored) => {
        const saved = stored[storageKey] as { integrations?: { notion?: NotionState & { pages?: NotionPage[] } } } | undefined;
        if (saved && !cancelled && saved.integrations?.notion) {
          const notionData = saved.integrations.notion;
          setNotion({
            connected: Boolean(notionData.connected),
            workspace_name: notionData.workspace_name || undefined,
            target_page_id: notionData.target_page_id || null,
            target_page_name: notionData.target_page_name || null,
          });
          if (Array.isArray(notionData.pages)) {
            setPages(notionData.pages);
          }
          setLoading(false);
        }
      });
    }

    void loadNotion().finally(() => { if (!cancelled) setLoading(false); });

    // Auto-check connection when user returns to extension panel
    const onFocus = () => {
      void loadNotion(true);
    };
    window.addEventListener('focus', onFocus);

    return () => {
      cancelled = true;
      window.removeEventListener('focus', onFocus);
    };
  }, [apiBase, userId]);

  useEffect(() => { setOutputLanguage(initialOutputLanguage); }, [initialOutputLanguage]);

  useEffect(() => {
    const handleRuntimeMessage = (msg: unknown) => {
      const data = msg as { type?: string; preferences?: { language?: string }; notion?: NotionState & { pages?: NotionPage[] } };
      if (data?.type === 'NOETIX_PREFERENCES_CHANGED' && typeof data.preferences?.language === 'string') {
        setOutputLanguage(data.preferences.language);
        onOutputLanguageChange(data.preferences.language);
      }
      if (data?.type === 'NOETIX_NOTION_STATUS_CHANGED') {
        if (data.notion) {
          setNotion({
            connected: Boolean(data.notion.connected),
            workspace_name: data.notion.workspace_name || undefined,
            target_page_id: data.notion.target_page_id || null,
            target_page_name: data.notion.target_page_name || null,
          });
          if (Array.isArray(data.notion.pages)) setPages(data.notion.pages);
          setLoading(false);
        }
        void loadNotion(true);
      }
    };
    chrome.runtime.onMessage.addListener(handleRuntimeMessage);
    return () => chrome.runtime.onMessage.removeListener(handleRuntimeMessage);
  }, [onOutputLanguageChange]);

  async function withBusy(action: () => Promise<void>) {
    setBusy(true); setError(''); setNotice('');
    try { await action(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'The request failed.'); }
    finally { setBusy(false); }
  }

  async function changeOutputLanguage(language: string) {
    if (language === outputLanguage) return;
    await withBusy(async () => {
      const response = await authenticatedFetch(apiBase, '/auth/preferences', {
        method: 'PUT',
        body: JSON.stringify({ language }),
      });
      if (!response.ok) throw new Error(await readError(response));
      setOutputLanguage(language);
      onOutputLanguageChange(language);
      const label = outputLanguages.find((item) => item.value === language)?.label ?? 'Match the video';
      setNotice(`AI responses will use ${label}.`);
    });
  }

  async function connectNotion() {
    await withBusy(async () => {
      const response = await authenticatedFetch(apiBase, '/integrations/notion/connect', { method: 'POST' });
      if (!response.ok) throw new Error(await readError(response));
      const result = await response.json() as { authorize_url: string };
      await chrome.tabs.create({ url: result.authorize_url });
      setNotice('Complete authorization in the Notion tab, then refresh the page list.');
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
      if (userId) {
        await updateCachedNotionTarget(userId, result.target_page_id, result.target_page_name);
      }
      setNotice(`Exports will be saved to “${result.target_page_name}”.`);
    });
  }

  async function signOut() {
    await withBusy(async () => {
      try { await authenticatedFetch(apiBase, '/auth/logout', { method: 'POST' }); }
      finally {
        await supabase.auth.signOut();
        onClose();
      }
    });
  }

  return <div className="settings-backdrop" role="presentation" onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="settings-panel settings-panel-redesigned" role="dialog" aria-modal="true" aria-labelledby="settings-heading">
      <header className="settings-header settings-header-redesigned">
        <div className="settings-title-icon"><Settings2 size={16}/></div>
        <div><span className="settings-kicker">NOETIX PREFERENCES</span><h2 id="settings-heading">Settings</h2><p>Make Noetix work your way.</p></div>
        <button className="icon-button" aria-label="Close settings" onClick={onClose}><X size={17}/></button>
      </header>
      <div className="settings-scroll settings-scroll-redesigned">
        <button className="settings-preferences-link" onClick={() => void chrome.tabs.create({ url: `${webAppUrl}/account/preferences?extId=${chrome.runtime.id}` })}><Settings2 size={14}/><span><strong>More preferences</strong><small>Choose your default summary style and export format</small></span><ExternalLink size={13}/></button>
        <section className="settings-language-card">
          <div className="settings-card-icon"><Languages size={17}/></div>
          <div className="settings-language-copy"><span className="settings-card-kicker">AI OUTPUT</span><h3>Response language</h3><p>Summaries, notes, and chat replies will use this language.</p></div>
          <label className="settings-language-select"><span className="sr-only">AI response language</span><select value={outputLanguage} onChange={(event) => void changeOutputLanguage(event.target.value)} disabled={busy || loading}>{outputLanguages.map((language) => <option key={language.value} value={language.value}>{language.label}</option>)}</select></label>
          {busy && <span className="settings-saving">Saving…</span>}
        </section>

        <section className="settings-section settings-notion-card">
          <div className="settings-section-heading"><div><span className="settings-card-kicker">YOUR WORKSPACE</span><h3>Notion</h3></div>{notion.connected && <span className="settings-connected-pill"><Check size={11}/>Connected</span>}</div>
          {loading ? <p className="settings-help">Loading your preferences…</p> : notion.connected ? <>
            <p className="settings-help">{notion.workspace_name || 'Your Notion workspace'}{notion.target_page_name ? ` · ${notion.target_page_name}` : ' · Choose where exports should go.'}</p>
            <div className="notion-page-list">{pages.length ? pages.map((page) => <button className={notion.target_page_id === page.id ? 'notion-page selected' : 'notion-page'} key={page.id} onClick={() => void selectPage(page)} disabled={busy}><span>{page.title}</span>{notion.target_page_id === page.id ? <Check size={14}/> : <ExternalLink size={12}/>}</button>) : <p className="settings-help">No available pages yet. Share a page with Noetix, then refresh.</p>}</div>
            <button className="settings-secondary" onClick={() => void withBusy(() => loadNotion(true))} disabled={busy}><RefreshCw size={13}/>Refresh pages</button>
          </> : <>
            <p className="settings-help">Connect Notion to send your video notes and summaries to a page you choose.</p>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button className="settings-primary settings-notion-connect" onClick={() => void connectNotion()} disabled={busy}><ExternalLink size={14}/>Connect Notion</button>
              <button className="settings-secondary" onClick={() => void withBusy(() => loadNotion(true))} disabled={busy}><RefreshCw size={13}/>Check status</button>
            </div>
          </>}
        </section>

        {notice && <p className="settings-notice" role="status">{notice}</p>}{error && <p className="settings-error" role="alert">{error}</p>}
        <button className="settings-signout settings-signout-redesigned" onClick={() => void signOut()} disabled={busy}><LogOut size={15}/>Sign out</button>
      </div>
    </section>
  </div>;
}
