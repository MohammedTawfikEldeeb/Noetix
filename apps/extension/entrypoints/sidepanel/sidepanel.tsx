import { useEffect, useRef, useState, type ReactNode } from 'react';
import { BookOpen, Sparkles, Search, Download, FileText, ListVideo, MessageCircle, StickyNote, RotateCw, Play, ChevronDown, RefreshCw, WandSparkles, ExternalLink } from 'lucide-react';

type PageInfo = { url: string; title: string; type: 'youtube' | 'unsupported' };
type ApiError = { error?: { code?: string; message?: string; retryable?: boolean } };
type ProcessResult = { transcript_status?: string; warnings?: string[]; content?: string };
type PanelTab = 'Summary' | 'Transcript' | 'Notes' | 'Chat';
type Segment = { text: string; start_seconds: number; duration_seconds?: number | null };
type ExportDestination = 'obsidian' | 'notion';
type ExportContentType = 'summary' | 'transcript';

function displayVideoTitle(title: string) {
  return title.replace(/\s*-\s*YouTube\s*$/i, '').trim() || 'YouTube video';
}

function ExportMenu({ contentType, disabled, exporting, onExport }: {
  contentType: ExportContentType;
  disabled: boolean;
  exporting: ExportDestination | null;
  onExport: (destination: ExportDestination, contentType: ExportContentType) => void;
}) {
  const [isOpen, setIsOpen] = useState(false);
  return <div className="export-menu">
    <button className="export-trigger" type="button" aria-expanded={isOpen} onClick={() => setIsOpen((open) => !open)} disabled={disabled || exporting !== null}>
      {exporting ? <span className="export-spinner"/> : <Download size={13}/>}<span>{exporting ? 'Exporting…' : 'Export'}</span><ChevronDown size={12}/>
    </button>
    {isOpen && <div className="export-options" role="menu">
      <button type="button" role="menuitem" onClick={() => { setIsOpen(false); onExport('obsidian', contentType); }} disabled={exporting !== null}>
        <Download size={13}/><span>Open in Obsidian</span>
      </button>
      <button type="button" role="menuitem" onClick={() => { setIsOpen(false); onExport('notion', contentType); }} disabled={exporting !== null}>
        <ExternalLink size={13}/><span>Save to Notion</span>
      </button>
    </div>}
  </div>;
}

function SummaryMarkdown({ text }: { text: string }) {
  const sections: { title: string; lines: string[] }[] = [];
  for (const line of text.split('\n')) {
    const heading = line.match(/^#{1,3}\s+(.+)/);
    if (heading) sections.push({ title: (heading[1] ?? 'Summary').replaceAll('**', ''), lines: [] });
    else {
      if (!sections.length) sections.push({ title: 'Summary', lines: [] });
      const currentSection = sections[sections.length - 1];
      if (currentSection) currentSection.lines.push(line);
    }
  }

  function cellsFromRow(line: string) {
    return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim().replaceAll('**', ''));
  }

  function isTableDivider(line: string) {
    const cells = cellsFromRow(line);
    return line.includes('|') && cells.length > 1 && cells.every((cell) => /^:?-{3,}:?$/.test(cell));
  }

  function renderLines(lines: string[]) {
    const nodes: ReactNode[] = [];
    let lineIndex = 0;
    while (lineIndex < lines.length) {
      const line = lines[lineIndex] ?? '';
      const nextLine = lines[lineIndex + 1];
      if (line.includes('|') && nextLine && isTableDivider(nextLine)) {
        const headers = cellsFromRow(line);
        const rows: string[][] = [];
        lineIndex += 2;
        while (lineIndex < lines.length && lines[lineIndex]?.includes('|')) {
          rows.push(cellsFromRow(lines[lineIndex] ?? ''));
          lineIndex += 1;
        }
        nodes.push(<div className="summary-table-wrap" key={`table-${lineIndex}-${nodes.length}`}><table className="summary-table">
          <thead><tr>{headers.map((cell, cellIndex) => <th key={cellIndex}>{cell}</th>)}</tr></thead>
          <tbody>{rows.map((row, tableRowIndex) => <tr key={tableRowIndex}>{headers.map((_, cellIndex) => <td key={cellIndex}>{row[cellIndex] ?? ''}</td>)}</tr>)}</tbody>
        </table></div>);
        continue;
      }
      if (line.includes('|') && !nextLine) { lineIndex += 1; continue; }
      if (isTableDivider(line)) { lineIndex += 1; continue; }
      const bullet = line.match(/^\s*[-*•]\s+(.+)/);
      const numbered = line.match(/^\s*\d+[.)]\s+(.+)/);
      const content = (bullet?.[1] ?? numbered?.[1] ?? line).replaceAll('**', '').trim();
      if (content) {
        if (bullet || numbered) nodes.push(<p className="summary-bullet" key={lineIndex}><span>{numbered ? `${line.match(/^\s*(\d+)/)?.[1]}.` : '•'}</span>{content}</p>);
        else nodes.push(<p key={lineIndex}>{content}</p>);
      }
      lineIndex += 1;
    }
    return nodes;
  }

  return <div className="summary-sections">{sections.map((section, sectionIndex) => <article className="summary-card streamed-card" key={`${section.title}-${sectionIndex}`}>
    <h2>{sectionIndex === 0 ? <Sparkles size={15}/> : null}{section.title}</h2>
    <div className="summary-copy">{renderLines(section.lines)}</div>
  </article>)}</div>;
}

function classify(url: string, title: string): PageInfo {
  try {
    const parsed = new URL(url);
    const type = parsed.hostname === 'youtube.com' || parsed.hostname.endsWith('.youtube.com') || parsed.hostname === 'youtu.be' ? 'youtube' : 'unsupported';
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
  const [summary, setSummary] = useState('');
  const [summaryBusy, setSummaryBusy] = useState(false);
  const [summaryPreparing, setSummaryPreparing] = useState(false);
  const [summaryError, setSummaryError] = useState('');
  const [exporting, setExporting] = useState<ExportDestination | null>(null);
  const [exportNotice, setExportNotice] = useState<{ message: string; url?: string } | null>(null);
  const transcriptLoadPromise = useRef<Promise<Segment[] | null> | null>(null);
  const summaryPreparingRef = useRef(false);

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
    if (!page?.url) return;
    setTranscript([]);
    setTranscriptLoaded(false);
    setSummary('');
    setSummaryError('');
  }, [page?.url]);

  useEffect(() => {
    if (activeTab === 'Transcript' && page?.type === 'youtube' && !transcriptLoaded && !busy) void loadTranscript(page.url, apiBase);
  }, [activeTab, page, transcriptLoaded, busy, apiBase]);

  async function process(url = page?.url, base = apiBase) {
    if (!url) return;
    const source = classify(url, page?.title ?? '');
    if (source.type === 'unsupported') return;
    setBusy(true);
    setStatus('Retrieving video information and available captions…');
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
          const event = JSON.parse(line.slice(6)) as { type: string; message?: string; data?: ProcessResult; code?: string };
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

  async function loadTranscript(url: string, base: string): Promise<Segment[] | null> {
    if (transcriptLoadPromise.current) return transcriptLoadPromise.current;
    const request = (async (): Promise<Segment[] | null> => {
    const videoId = new URL(url).searchParams.get('v') ?? url.match(/(?:youtu\.be\/|shorts\/|embed\/)([\w-]{11})/)?.[1];
    if (!videoId) { setStatus('Open a YouTube video to load its transcript.'); return null; }
    setTranscript([]); setSummary(''); setSummaryError(''); setBusy(true); setStatus('Loading transcript…');
    const loadedSegments: Segment[] = [];
    let completed = false;
    try {
      const response = await fetch(`${base.replace(/\/$/, '')}/transcripts/youtube/${videoId}/stream`);
      if (!response.ok || !response.body) { const data = await response.json() as ApiError; throw new Error(data.error?.message ?? `Transcript request failed (${response.status}).`); }
      const reader = response.body.getReader(); const decoder = new TextDecoder(); let buffer = '';
      while (true) {
        const { value, done } = await reader.read(); if (done) break;
        buffer += decoder.decode(value, { stream: true }); const frames = buffer.split('\n\n'); buffer = frames.pop() ?? '';
        for (const frame of frames) {
          const line = frame.split('\n').find((part) => part.startsWith('data: ')); if (!line) continue;
          const event = JSON.parse(line.slice(6)) as { type: string; stage?: string; message?: string; segments?: Segment[]; data?: { language?: string; segment_count?: number; title?: string } };
          if (event.type === 'stage') setStatus(event.message ?? 'Loading transcript…');
          else if (event.type === 'error') throw new Error(event.message ?? 'Transcript request failed.');
          else if (event.type === 'chunk') {
            const nextSegments = event.segments ?? [];
            loadedSegments.push(...nextSegments);
            setTranscript((previous) => [...previous, ...nextSegments]);
          }
          else if (event.type === 'result') {
            completed = true;
            setTranscriptLoaded(true);
            if (event.data?.title) setPage((current) => current ? { ...current, title: event.data?.title ?? current.title } : current);
            setStatus(`Transcript ready${event.data?.language ? ` · ${event.data.language}` : ''}.`);
          }
        }
      }
      return completed && loadedSegments.length ? loadedSegments : null;
    } catch (error) { setStatus(error instanceof Error ? error.message : 'Could not load this transcript.'); setTranscriptLoaded(true); return null; }
    finally { setBusy(false); }
    })();
    transcriptLoadPromise.current = request;
    try { return await request; }
    finally { if (transcriptLoadPromise.current === request) transcriptLoadPromise.current = null; }
  }

  async function generateSummary(sourceTranscript = transcript) {
    if (!page || !sourceTranscript.length || summaryBusy) return;
    setSummary(''); setSummaryError(''); setSummaryBusy(true);
    try {
      const response = await fetch(`${apiBase.replace(/\/$/, '')}/summaries/stream`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ video_title: displayVideoTitle(page.title), source_url: page.url, transcript: sourceTranscript.map(({ text, start_seconds }) => ({ text, start_seconds })) }),
      });
      if (!response.ok || !response.body) {
        const detail = await response.json().catch(() => null) as ApiError | null;
        throw new Error(detail?.error?.message ?? `Summary request failed (${response.status}).`);
      }
      const reader = response.body.getReader(); const decoder = new TextDecoder(); let buffer = '';
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const frames = buffer.split('\n\n'); buffer = frames.pop() ?? '';
        for (const frame of frames) {
          const line = frame.split('\n').find((part) => part.startsWith('data: ')); if (!line) continue;
          const event = JSON.parse(line.slice(6)) as { type: string; text?: string; message?: string };
          if (event.type === 'delta' && event.text) setSummary((previous) => previous + event.text);
          else if (event.type === 'error') throw new Error(event.message ?? 'Summary generation failed.');
        }
      }
    } catch (error) {
      setSummaryError(error instanceof Error ? error.message : 'Could not generate the summary.');
    } finally { setSummaryBusy(false); }
  }

  async function openSummary() {
    setActiveTab('Summary');
    if (summary || summaryBusy || summaryPreparingRef.current) return;
    if (!page || page.type !== 'youtube') {
      setSummaryError('Open a YouTube video to create a transcript-based summary.');
      return;
    }
    summaryPreparingRef.current = true;
    setSummaryPreparing(true);
    setSummaryError('');
    try {
      const transcriptForSummary = transcriptLoadPromise.current
        ? await transcriptLoadPromise.current
        : transcript.length ? transcript : await loadTranscript(page.url, apiBase);
      if (!transcriptForSummary?.length) {
        setSummaryError('Could not load a transcript for this video. Check the transcript tab for details, then try again.');
        return;
      }
      await generateSummary(transcriptForSummary);
    } finally {
      summaryPreparingRef.current = false;
      setSummaryPreparing(false);
    }
  }

  function timestamp(seconds: number) {
    const totalSeconds = Math.floor(seconds);
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const remainder = totalSeconds % 60;
    return hours
      ? `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`
      : `${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`;
  }

  function contentForExport(contentType: ExportContentType) {
    return contentType === 'summary'
      ? formatSummaryForExport(summary)
      : `## Transcript\n\n${transcript.map((segment) => `- **${timestamp(segment.start_seconds)}** ${segment.text}`).join('\n')}`;
  }

  function formatSummaryForExport(markdown: string) {
    const videoUrl = page?.url ?? '';
    const lines = markdown.split(/\r?\n/);
    const sections: Array<{ title: string; lines: string[] }> = [];
    for (const line of lines) {
      const heading = line.match(/^##\s+(.+)$/);
      if (heading) sections.push({ title: heading[1]!.trim(), lines: [] });
      else if (sections.length) sections[sections.length - 1]!.lines.push(line);
    }

    return sections.map(({ title, lines: body }) => {
      const text = body.join('\n').trim();
      if (!text) return '';
      if (/^overview$/i.test(title)) return `> [!abstract] The big picture\n${text.split(/\r?\n/).filter(Boolean).map((line) => `> ${line}`).join('\n')}`;
      if (/^key takeaways$/i.test(title)) {
        const points = text.split(/\r?\n/).filter((line) => /^\s*(?:[-*+]\s+|\d+[.)]\s+)/.test(line));
        if (!points.length) return `## ${title}\n\n${text}`;
        return `## ${title}\n\n${points.map((point) => {
          const content = point.replace(/^\s*(?:[-*+]\s+|\d+[.)]\s+)/, '').trim();
          const labeled = content.match(/^\*\*(.+?)\*\*\s*[-–—:：]\s*(.+)$/);
          const label = labeled?.[1] ?? 'Key idea';
          const detail = labeled?.[2] ?? content.replace(/^\*\*|\*\*$/g, '');
          return `> [!tip] ${label}\n> ${detail}`;
        }).join('\n\n')}`;
      }
      if (/^evidence and examples$/i.test(title)) {
        const items = text.split(/\r?\n/).filter((line) => /^\s*(?:[-*+]\s+|\d+[.)]\s+)/.test(line));
        if (!items.length) return `## ${title}\n\n${text}`;
        return `## ${title}\n\n${items.map((item) => `- ${item.replace(/^\s*(?:[-*+]\s+|\d+[.)]\s+)/, '').trim()}`).join('\n')}`;
      }
      if (/^nuance and conclusion$/i.test(title)) return `> [!summary] The takeaway\n${text.split(/\r?\n/).filter(Boolean).map((line) => `> ${line}`).join('\n')}`;
      if (/^chapters$/i.test(title)) {
        const rows = text.split(/\r?\n/).filter((line) => /^\|/.test(line) && !/^\|\s*:?-{3,}/.test(line));
        const chapters = rows.slice(1).map((row) => row.split('|').slice(1, -1).map((cell) => cell.trim()));
        const tableRows = chapters.map(([time, name, description]) => {
          const seconds = time?.match(/^(\d{2}):(\d{2})(?::(\d{2}))?$/);
          const at = seconds ? (seconds[3] ? Number(seconds[1]) * 3600 + Number(seconds[2]) * 60 + Number(seconds[3]) : Number(seconds[1]) * 60 + Number(seconds[2])) : null;
          const link = at === null ? time : `[${time}](${videoUrl}${videoUrl.includes('?') ? '&' : '?'}t=${at}s)`;
          return [link ?? '', name ?? '', description ?? ''].map((cell) => cell.replace(/\|/g, '\\|'));
        });
        return `## ${title}\n\n| Timestamp | Chapter | What is covered |\n| --- | --- | --- |\n${tableRows.map((row) => `| ${row.join(' | ')} |`).join('\n')}`;
      }
      return `## ${title}\n\n${text}`;
    }).filter(Boolean).join('\n\n');
  }

  function markdownForExport(contentType: ExportContentType) {
    if (!page) return '';
    const content = contentForExport(contentType);
    return `---\ntags:\n  - youtube\n  - noetix\ncontent_type: ${contentType}\nsource_url: ${JSON.stringify(page.url)}\n---\n\n> [!info] Source video\n> [Watch on YouTube](${page.url})\n\n${content}`;
  }

  function openExternalApp(url: string, targetWindow: Window | null) {
    if (targetWindow) {
      targetWindow.location.replace(url);
      return;
    }
    const link = document.createElement('a');
    link.href = url;
    link.target = '_blank';
    link.rel = 'noreferrer';
    document.body.append(link);
    link.click();
    link.remove();
  }

  async function exportContent(destination: ExportDestination, contentType: ExportContentType) {
    if (!page) return;
    const markdown = markdownForExport(contentType);
    if (!markdown.trim()) return;
    setExporting(destination);
    setExportNotice(null);
    let handoffWindow: Window | null = null;
    try {
      if (destination === 'obsidian') {
        const safeTitle = displayVideoTitle(page.title)
          .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
          .replace(/\s+/g, ' ')
          .replace(/[. ]+$/g, '')
          .trim() || 'YouTube video';
        handoffWindow = window.open('about:blank', '_blank');
        await navigator.clipboard.writeText(markdown);
        const obsidianUrl = `obsidian://new?file=${encodeURIComponent(`Noetix/${safeTitle}.md`)}&clipboard=true&overwrite=true&paneType=tab`;
        openExternalApp(obsidianUrl, handoffWindow);
        handoffWindow = null;
        setExportNotice({ message: `Opening “${safeTitle}” in Obsidian. Allow Chrome to open the app if prompted.` });
      } else {
        handoffWindow = window.open('about:blank', '_blank');
        const response = await fetch(`${apiBase.replace(/\/$/, '')}/exports/notion`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: displayVideoTitle(page.title), source_url: page.url, content_type: contentType, content: contentForExport(contentType) }),
        });
        const result = await response.json().catch(() => null) as { page_url?: string; error?: { message?: string } } | null;
        if (!response.ok || !result?.page_url) {
          throw new Error(result?.error?.message ?? `Notion export failed (${response.status}).`);
        }
        if (handoffWindow) {
          handoffWindow.location.replace(result.page_url);
          handoffWindow = null;
          setExportNotice({ message: 'Saved to Notion and opening the video page.' });
        } else {
          setExportNotice({ message: 'Saved to Notion. Open the new page:', url: result.page_url });
        }
      }
    } catch (error) {
      handoffWindow?.close();
      setExportNotice({ message: error instanceof Error ? error.message : 'Could not export this content.' });
    } finally { setExporting(null); }
  }

  const shownTranscript = transcript.filter((segment) => segment.text.toLowerCase().includes(searchTerm.toLowerCase()));
  return <main className="shell">
    <header className="topbar"><div className="brand"><span className="mark"><Sparkles size={17} /></span><div><strong>Noetix</strong><small>Understand More. Remember Better.</small></div></div><button className="icon-button" title="Settings" onClick={async () => { const value = window.prompt('Noetix API base URL', apiBase); if (!value) return; try { const parsed = new URL(value); if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error(); if (parsed.protocol === 'https:') await chrome.permissions.request({ origins: [`${parsed.origin}/*`] }); await chrome.storage.local.set({ apiBase: value.replace(/\/$/, '') }); setApiBase(value.replace(/\/$/, '')); setStatus('API URL saved.'); } catch { setStatus('Enter a valid HTTP or HTTPS API URL.'); } }}>•••</button></header>
    <section className="video-card"><div className="video-thumb"><Play size={17} fill="currentColor" /></div><div className="video-info"><div className="sync-line"><span className="sync-dot" /> {busy ? 'Syncing transcript' : 'YouTube video'} <span className="domain">• youtube.com</span></div><h1>{page ? displayVideoTitle(page.title) : 'Open a YouTube video'}</h1><div className="video-url">{page?.url ?? 'Your active video will appear here'}</div></div><button className="icon-button settings" title="API settings" onClick={() => setStatus(`API: ${apiBase}`)}>⋯</button></section>
    <nav className="tabs" aria-label="Video sections">{(['Summary', 'Transcript', 'Notes', 'Chat'] as PanelTab[]).map((tab) => { const Icon = tab === 'Summary' ? FileText : tab === 'Transcript' ? ListVideo : tab === 'Notes' ? StickyNote : MessageCircle; return <button key={tab} className={activeTab === tab ? 'tab active' : 'tab'} onClick={() => tab === 'Summary' ? void openSummary() : setActiveTab(tab)}><Icon size={14}/>{tab}</button>; })}</nav>
    {exportNotice && <div className="export-notice" role="status">{exportNotice.message}{exportNotice.url && <a href={exportNotice.url} target="_blank" rel="noreferrer">Open page</a>}</div>}
    {activeTab === 'Transcript' && <>
      <div className="transcript-tools"><label className="search-box"><Search size={15}/><input aria-label="Search transcript" placeholder="Search transcript" value={searchTerm} onChange={(event) => setSearchTerm(event.target.value)}/>{searchTerm && <button onClick={() => setSearchTerm('')}>×</button>}</label><ExportMenu contentType="transcript" disabled={!transcript.length} exporting={exporting} onExport={exportContent}/></div>
      <div className="chapter-row"><button onClick={() => setChapter(chapter === 'All chapters' ? 'Chapter 1' : 'All chapters')}>{chapter}<ChevronDown size={14}/></button><span className="language">{transcript.length ? 'Transcript ready' : busy ? 'Loading…' : 'Auto transcript'}</span><button className="tool-button" onClick={() => {setTranscript([]);setTranscriptLoaded(false);}} title="Reload transcript"><RotateCw size={14}/></button></div>
    </>}
    {busy && <section className="status-card"><span className="pulse" />{status}</section>}
    <section className={`content-view ${activeTab.toLowerCase()}`}>
      {activeTab === 'Transcript' ? shownTranscript.length ? shownTranscript.map((segment, index) => <article className="segment" key={`${segment.start_seconds}-${index}`}><time><Play size={10} fill="currentColor"/>{new Date(segment.start_seconds * 1000).toISOString().slice(14, 19)}</time><p>{segment.text}</p></article>) : <div className="empty"><BookOpen size={24}/><h2>{transcriptLoaded ? 'Transcript unavailable' : 'Waiting for transcript'}</h2><p>{status}</p></div>
       : activeTab === 'Summary' ? <div className="summary-live">
          <div className="summary-heading"><div><div className="eyebrow">VIDEO INSIGHTS</div><h2>Summary</h2></div><span className="model-chip"><span className="sync-dot"/>LLM · streaming</span></div>
          <p className="summary-intro">A detailed, transcript-grounded guide to the full video.</p>
          {summaryPreparing && !transcript.length ? <div className="summary-placeholder is-loading"><span className="button-spinner"/><strong>Loading video transcript…</strong><span>Once it is ready, the detailed summary will start automatically.</span></div> : !transcript.length ? <div className="empty summary-empty"><BookOpen size={23}/><h2>Transcript needed</h2><p>Could not find a transcript to summarize. Check the transcript tab, then click Summary to try again.</p></div> : <>
            <div className="summary-actions"><span>{summary ? 'Detailed notes · generated from transcript' : `${transcript.length} transcript sections ready`}</span><div className="summary-action-buttons">{summary && <ExportMenu contentType="summary" disabled={summaryBusy || summaryPreparing} exporting={exporting} onExport={exportContent}/>}<button className="primary-action" onClick={() => void generateSummary()} disabled={summaryBusy || summaryPreparing}>{summaryBusy || summaryPreparing ? <><span className="button-spinner"/>{summaryPreparing ? 'Preparing…' : 'Generating…'}</> : summary ? <><RefreshCw size={13}/>Regenerate</> : <><WandSparkles size={14}/>Generate detailed summary</>}</button></div></div>
            {summaryError && <div className="summary-error" role="alert"><strong>Couldn’t generate summary</strong><span>{summaryError}</span><small>Check LLM_PROVIDER and the matching API key in apps/backend/.env, then restart the API.</small></div>}
            {summary ? <SummaryMarkdown text={summary}/>: !summaryBusy && !summaryError ? <div className="summary-placeholder"><Sparkles size={20}/><strong>Your video summary will appear here</strong><span>The configured provider streams the result as it writes. You can switch providers in the backend configuration.</span></div> : null}
            {summaryBusy && !summary && <div className="summary-placeholder is-loading"><span className="button-spinner"/><strong>Reading the transcript…</strong><span>Connecting to the summary model.</span></div>}
            {summaryBusy && summary && <div className="stream-indicator"><span className="pulse"/>Writing summary…</div>}
          </>}
       </div>
       : activeTab === 'Notes' ? <><div className="demo-label">PREVIEW · MOCK DATA</div><textarea className="note-input" placeholder="Leave your thoughts, findings, etc."/><button className="suggest-button"><Sparkles size={14}/> Suggest Highlights</button><h2 className="section-heading">Highlights & Notes</h2><div className="empty"><StickyNote size={24}/><h2>No highlights yet</h2><p>Select transcript text to save a highlight.</p></div></>
       : <><div className="demo-label">PREVIEW · MOCK DATA</div><div className="chat-empty"><MessageCircle size={25}/><h2>Chat about this video</h2><p>Ask anything about this video — answers will be grounded in its transcript.</p><button>What are the key takeaways?</button><button>Explain this in simple terms</button><button>Any counterpoints to consider?</button></div><div className="chat-input"><input placeholder="Ask about this video…" value={chatPrompt} onChange={(e)=>setChatPrompt(e.target.value)}/><button onClick={()=>setChatPrompt('')}>↑</button></div></>}
    </section>
    <footer className="footer"><span>NOETIX · YOUTUBE ASSISTANT</span><span>Temporary by default</span></footer>
  </main>;
}
