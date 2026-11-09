import { useEffect, useState } from 'react';
import { BookOpen, Globe2, Sparkles, Search, Download, FileText, ListVideo, MessageCircle, StickyNote, RotateCw, Copy, Play, ChevronDown } from 'lucide-react';

type PageInfo = { url: string; title: string; type: 'youtube' | 'webpage' | 'unsupported' };
type ApiError = { error?: { code?: string; message?: string; retryable?: boolean } };
type PanelTab = 'Summary' | 'Transcript' | 'Notes' | 'Chat';
type Segment = { text: string; start_seconds: number; duration_seconds?: number | null };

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
  const [activeTab, setActiveTab] = useState<PanelTab>('Transcript');
  const [transcript, setTranscript] = useState<Segment[]>([]);
  const [transcriptLoaded, setTranscriptLoaded] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [chapter, setChapter] = useState('All chapters');
  const [chatPrompt, setChatPrompt] = useState('');
  const [summary, setSummary] = useState('Transcription is ready. Summary generation will be enabled when an LLM provider is configured.');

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

  useEffect(() => {
    if (activeTab === 'Transcript' && page?.type === 'youtube' && !transcriptLoaded && !busy) void loadTranscript(page.url, apiBase);
  }, [activeTab, page, transcriptLoaded, busy, apiBase]);

  async function process(url = page?.url, base = apiBase) {
    if (!url) return;
    const source = classify(url, page?.title ?? '');
    if (source.type === 'unsupported') return;
    setBusy(true);
    setStatus(source.type === 'youtube' ? 'Retrieving video information and available captions…' : 'Extracting webpage content…');
    try {
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      let context: Record<string, unknown> = {};
      if (source.type === 'youtube' && tab?.id !== undefined) {
        try { context = await chrome.tabs.sendMessage(tab.id, { type: 'NOETIX_READ_VIDEO_CONTEXT' }); } catch { /* Transcript UI may not be open. */ }
      }
      const response = await fetch(`${base.replace(/\/$/, '')}/content/process/stream`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source_type: source.type, url, ...context }),
      });
      if (!response.ok || !response.body) throw new Error(`Request failed (${response.status}).`);
      const reader = response.body.getReader(); const decoder = new TextDecoder(); let buffer = '';
      while (true) {
        const { value, done } = await reader.read(); if (done) break;
        buffer += decoder.decode(value, { stream: true }); const frames = buffer.split('\n\n'); buffer = frames.pop() ?? '';
        for (const frame of frames) {
          const line = frame.split('\n').find((part) => part.startsWith('data: ')); if (!line) continue;
          const event = JSON.parse(line.slice(6)) as { type: string; message?: string; data?: Result; code?: string };
          if (event.type === 'stage') setStatus(event.message ?? 'Processing…');
          if (event.type === 'error') throw new Error(event.message ?? event.code ?? 'Processing failed.');
          if (event.type === 'result' && event.data) setStatus(event.data.transcript_status === 'unavailable' ? (event.data.warnings?.[0] ?? 'Transcript unavailable.') : `Content ready${event.data.content ? ` (${event.data.content.length.toLocaleString()} characters)` : ''}.`);
        }
      }
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Could not connect to the Noetix API. Check the API URL and try again.');
    } finally {
      setBusy(false);
    }
  }

  async function loadTranscript(url: string, base: string) {
    const videoId = new URL(url).searchParams.get('v') ?? url.match(/(?:youtu\.be\/|shorts\/|embed\/)([\w-]{11})/)?.[1];
    if (!videoId) { setStatus('Open a YouTube video to load its transcript.'); return; }
    setBusy(true); setStatus('Loading transcript…');
    try {
      const response = await fetch(`${base.replace(/\/$/, '')}/transcripts/youtube/${videoId}/stream`);
      if (!response.ok || !response.body) { const data = await response.json() as ApiError; throw new Error(data.error?.message ?? `Transcript request failed (${response.status}).`); }
      const reader = response.body.getReader(); const decoder = new TextDecoder(); let buffer = '';
      while (true) {
        const { value, done } = await reader.read(); if (done) break;
        buffer += decoder.decode(value, { stream: true }); const frames = buffer.split('\n\n'); buffer = frames.pop() ?? '';
        for (const frame of frames) {
          const line = frame.split('\n').find((part) => part.startsWith('data: ')); if (!line) continue;
          const event = JSON.parse(line.slice(6)) as { type: string; stage?: string; message?: string; segments?: Segment[]; data?: { language?: string; segment_count?: number } };
          if (event.type === 'stage') setStatus(event.message ?? 'Loading transcript…');
          else if (event.type === 'error') throw new Error(event.message ?? 'Transcript request failed.');
          else if (event.type === 'chunk') setTranscript((previous) => [...previous, ...(event.segments ?? [])]);
          else if (event.type === 'result') { setTranscriptLoaded(true); setStatus(`Transcript ready${event.data?.language ? ` · ${event.data.language}` : ''}.`); }
        }
      }
    } catch (error) { setStatus(error instanceof Error ? error.message : 'Could not load this transcript.'); setTranscriptLoaded(true); }
    finally { setBusy(false); }
  }

  function exportTranscript() {
    if (!transcript.length) return;
    const text = transcript.map((segment) => `${new Date(segment.start_seconds * 1000).toISOString().slice(14, 19)}\n${segment.text}`).join('\n\n');
    const link = document.createElement('a'); link.href = URL.createObjectURL(new Blob([text], { type: 'text/vtt' })); link.download = 'noetix-transcript.txt'; link.click(); URL.revokeObjectURL(link.href);
  }

  const shownTranscript = transcript.filter((segment) => segment.text.toLowerCase().includes(searchTerm.toLowerCase()));
  return <main className="shell">
    <header className="topbar"><div className="brand"><span className="mark"><Sparkles size={17} /></span><div><strong>Noetix</strong><small>Understand More. Remember Better.</small></div></div><button className="icon-button" title="Settings" onClick={async () => { const value = window.prompt('Noetix API base URL', apiBase); if (!value) return; try { const parsed = new URL(value); if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error(); if (parsed.protocol === 'https:') await chrome.permissions.request({ origins: [`${parsed.origin}/*`] }); await chrome.storage.local.set({ apiBase: value.replace(/\/$/, '') }); setApiBase(value.replace(/\/$/, '')); setStatus('API URL saved.'); } catch { setStatus('Enter a valid HTTP or HTTPS API URL.'); } }}>•••</button></header>
    <section className="video-card"><div className="video-thumb"><Play size={17} fill="currentColor" /></div><div className="video-info"><div className="sync-line"><span className="sync-dot" /> {busy ? 'Syncing transcript' : 'YouTube video'} <span className="domain">• youtube.com</span></div><h1>{page?.title ?? 'Open a YouTube video'}</h1><div className="video-url">{page?.url ?? 'Your active video will appear here'}</div></div><button className="icon-button settings" title="API settings" onClick={() => setStatus(`API: ${apiBase}`)}>⋯</button></section>
    <nav className="tabs" aria-label="Video sections">{(['Summary', 'Transcript', 'Notes', 'Chat'] as PanelTab[]).map((tab) => { const Icon = tab === 'Summary' ? FileText : tab === 'Transcript' ? ListVideo : tab === 'Notes' ? StickyNote : MessageCircle; return <button key={tab} className={activeTab === tab ? 'tab active' : 'tab'} onClick={() => setActiveTab(tab)}><Icon size={14}/>{tab}</button>; })}</nav>
    {activeTab === 'Transcript' && <>
      <div className="transcript-tools"><label className="search-box"><Search size={15}/><input aria-label="Search transcript" placeholder="Search transcript" value={searchTerm} onChange={(event) => setSearchTerm(event.target.value)}/>{searchTerm && <button onClick={() => setSearchTerm('')}>×</button>}</label><button className="tool-button" onClick={exportTranscript} disabled={!transcript.length}><Download size={15}/></button></div>
      <div className="chapter-row"><button onClick={() => setChapter(chapter === 'All chapters' ? 'Chapter 1' : 'All chapters')}>{chapter}<ChevronDown size={14}/></button><span className="language">{transcript.length ? 'Transcript ready' : busy ? 'Loading…' : 'Auto transcript'}</span><button className="tool-button" onClick={() => {setTranscript([]);setTranscriptLoaded(false);}} title="Reload transcript"><RotateCw size={14}/></button></div>
    </>}
    {busy && <section className="status-card"><span className="pulse" />{status}</section>}
    <section className={`content-view ${activeTab.toLowerCase()}`}>
      {activeTab === 'Transcript' ? shownTranscript.length ? shownTranscript.map((segment, index) => <article className="segment" key={`${segment.start_seconds}-${index}`}><time><Play size={10} fill="currentColor"/>{new Date(segment.start_seconds * 1000).toISOString().slice(14, 19)}</time><p>{segment.text}</p></article>) : <div className="empty"><BookOpen size={24}/><h2>{transcriptLoaded ? 'Transcript unavailable' : 'Waiting for transcript'}</h2><p>{status}</p></div>
       : activeTab === 'Summary' ? <><div className="demo-label">PREVIEW · MOCK DATA</div><div className="summary-switch"><button className="selected">Quick Summary</button><button>Detailed Notes</button><button>Study Guide</button></div><article className="summary-card"><h2><Sparkles size={15}/> Executive Overview</h2><p>{transcript.length ? `Transcript loaded with ${transcript.length} readable sections. AI summary will appear here when the LLM connection is enabled.` : 'This video explores its central ideas, supporting evidence, and practical implications. Generate a transcript first, then summarize it here.'}</p></article><article className="summary-card"><h2>Key Takeaways <span>Preview</span></h2><ul><li>Main argument and evidence from the video.</li><li>Important examples, figures, and context.</li><li>Practical implications and open questions.</li></ul></article><article className="summary-card"><h2>Core Chapters</h2>{(transcript.slice(0,4).length ? transcript.slice(0,4) : [{start_seconds:0,text:'Introduction and overview'} as Segment]).map((segment,i)=><div className="chapter-item" key={i}><time>{new Date(segment.start_seconds*1000).toISOString().slice(14,19)}</time><span>{segment.text.slice(0,60)}</span></div>)}</article></>
       : activeTab === 'Notes' ? <><div className="demo-label">PREVIEW · MOCK DATA</div><textarea className="note-input" placeholder="Leave your thoughts, findings, etc."/><button className="suggest-button"><Sparkles size={14}/> Suggest Highlights</button><h2 className="section-heading">Highlights & Notes</h2><div className="empty"><StickyNote size={24}/><h2>No highlights yet</h2><p>Select transcript text to save a highlight.</p></div></>
       : <><div className="demo-label">PREVIEW · MOCK DATA</div><div className="chat-empty"><MessageCircle size={25}/><h2>Chat about this video</h2><p>Ask anything about this video — answers will be grounded in its transcript.</p><button>What are the key takeaways?</button><button>Explain this in simple terms</button><button>Any counterpoints to consider?</button></div><div className="chat-input"><input placeholder="Ask about this video…" value={chatPrompt} onChange={(e)=>setChatPrompt(e.target.value)}/><button onClick={()=>setChatPrompt('')}>↑</button></div></>}
    </section>
    <footer className="footer"><span>NOETIX · YOUTUBE ASSISTANT</span><span>Temporary by default</span></footer>
  </main>;
}
