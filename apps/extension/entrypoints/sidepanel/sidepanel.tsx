import { useEffect, useState } from 'react';
import { BookOpen, Globe2, Sparkles } from 'lucide-react';

type PageInfo = { url: string; title: string; type: 'youtube' | 'webpage' | 'unsupported' };
type ApiError = { error?: { code?: string; message?: string; retryable?: boolean } };

function classify(url: string, title: string): PageInfo {
  try {
    const parsed = new URL(url);
    const type = parsed.hostname === 'youtube.com' || parsed.hostname.endsWith('.youtube.com') ? 'youtube' : parsed.protocol.startsWith('http') ? 'webpage' : 'unsupported';
    return { url, title: title || parsed.hostname, type };
  } catch {
    return { url, title, type: 'unsupported' };
  }
}

export function SidePanel() {
  const [page, setPage] = useState<PageInfo>();
  const [status, setStatus] = useState('Ready when you are.');
  const [busy, setBusy] = useState(false);
  const [apiBase, setApiBase] = useState('http://127.0.0.1:8000/api/v1');

  useEffect(() => {
    void chrome.storage.local.get({ apiBase }).then(({ apiBase: saved }) => setApiBase(saved));
    void chrome.tabs.query({ active: true, lastFocusedWindow: true }).then(([tab]) => {
      if (tab?.url) setPage(classify(tab.url, tab.title ?? ''));
    });
    void chrome.storage.session.get('pendingSource').then(async ({ pendingSource }) => {
      if (!pendingSource) return;
      if (pendingSource.url) setPage(classify(pendingSource.url, pendingSource.title ?? ''));
      await chrome.storage.session.remove('pendingSource');
      if (pendingSource.autoProcess) {
        const { apiBase: savedBase } = await chrome.storage.local.get({ apiBase });
        setApiBase(savedBase);
        void process(pendingSource.url, savedBase);
      }
    });
  }, []);

  async function process(url = page?.url, base = apiBase) {
    if (!url) return;
    const source = classify(url, page?.title ?? '');
    if (source.type === 'unsupported') return;
    setBusy(true);
    setStatus(source.type === 'youtube' ? 'Retrieving video information and available captions…' : 'Extracting webpage content…');
    try {
      const response = await fetch(`${base.replace(/\/$/, '')}/content/process`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source_type: source.type, url }),
      });
      const result = await response.json() as ApiError & { content?: string };
      if (!response.ok) throw new Error(result.error?.message ?? `Request failed (${response.status}).`);
      setStatus('Content is ready for summaries and insights.');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Could not connect to the Noetix API. Check the API URL and try again.');
    } finally {
      setBusy(false);
    }
  }

  return <main className="shell">
    <header className="header"><div className="brand"><span className="mark"><Sparkles size={18} /></span><div><strong>Noetix</strong><small>Understand More. Remember Better.</small></div></div><button className="icon-button" title="Set API URL" onClick={async () => { const value = window.prompt('Noetix API base URL', apiBase); if (!value) return; try { const parsed = new URL(value); if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error(); if (parsed.protocol === 'https:') await chrome.permissions.request({ origins: [`${parsed.origin}/*`] }); await chrome.storage.local.set({ apiBase: value.replace(/\/$/, '') }); setApiBase(value.replace(/\/$/, '')); setStatus('API URL saved.'); } catch { setStatus('Enter a valid HTTP or HTTPS API URL.'); } }}>⋯</button></header>
    <section className="source-card"><div className="eyebrow">CURRENT SOURCE</div><div className="source-title">{page?.title ?? 'Finding the active page…'}</div><div className="source-url">{page?.url ?? ''}</div><div className="source-type">{page?.type === 'youtube' ? <BookOpen size={14} /> : <Globe2 size={14} />}{page?.type === 'youtube' ? 'YouTube video' : page?.type === 'webpage' ? 'Webpage' : page?.type === 'unsupported' ? 'Unsupported page' : 'Detecting source'}</div></section>
    <button className="primary" disabled={busy || !page || page.type === 'unsupported'} onClick={() => void process()}><Sparkles size={17} />{busy ? 'Processing…' : 'Understand this content'}</button>
    <section className="status-card"><span className={busy ? 'pulse' : 'status-dot'} />{status}</section>
    <section className="empty"><div className="empty-icon"><BookOpen size={22} /></div><h2>Your insights will appear here</h2><p>Process a video or webpage to see summaries, takeaways, transcripts, and notes.</p></section>
    <footer>Content stays temporary unless you export it.</footer>
  </main>;
}
