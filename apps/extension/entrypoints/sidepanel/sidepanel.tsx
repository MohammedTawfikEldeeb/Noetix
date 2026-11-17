import { useEffect, useRef, useState, type ReactNode } from 'react';
import { BookOpen, Sparkles, Search, Download, FileText, ListVideo, MessageCircle, StickyNote, RotateCw, Play, ChevronDown, RefreshCw, WandSparkles, ExternalLink, Settings2, Send, Trash2, LockKeyhole, ArrowUpRight } from 'lucide-react';
import type { Session } from '@supabase/supabase-js';
import { AccountSettings } from './AccountSettings';
import { apiFetch, authenticatedFetch, configuredApiBase, ensureOriginPermission, supabase } from './auth';
import brandWordmark from '../../../../assets/fullword_notix_withoutbackground.png';
import videoPreview from '../../../../assets/youtube-learning-thumbnail.png';

const noetixWebBase = ((import.meta.env.VITE_NOETIX_WEB_URL as string | undefined) || 'http://localhost:5173').replace(/\/$/, '');
type PendingGuestResult = { source_url: string; title: string; author?: string | null; language?: string | null; transcript: Segment[]; summary?: string };
type PendingExportIntent = { destination: ExportDestination; contentType: ExportContentType };

type PageInfo = { url: string; title: string; type: 'youtube' | 'unsupported' };
type ApiError = { detail?: string; error?: { code?: string; message?: string; retryable?: boolean } };
type ProcessResult = { transcript_status?: string; warnings?: string[]; content?: string };
type PanelTab = 'Summary' | 'Transcript' | 'Notes' | 'Chat';
type Segment = { text: string; start_seconds: number; duration_seconds?: number | null };
type ExportDestination = 'obsidian' | 'notion';
type ExportContentType = 'summary' | 'transcript';

function displayVideoTitle(title: string) {
  return title.replace(/\s*-\s*YouTube\s*$/i, '').trim() || 'YouTube video';
}

function youtubeVideoId(url: string | undefined) {
  if (!url) return undefined;
  try {
    const parsed = new URL(url);
    if (parsed.hostname !== 'youtu.be' && parsed.hostname !== 'youtube.com' && !parsed.hostname.endsWith('.youtube.com')) return undefined;
    const pathId = parsed.pathname.match(/^\/(?:shorts|embed|live)\/([\w-]{11})/i)?.[1];
    const id = parsed.hostname === 'youtu.be'
      ? parsed.pathname.split('/').filter(Boolean)[0]
      : parsed.searchParams.get('v') ?? pathId;
    return id && /^[\w-]{11}$/.test(id) ? id : undefined;
  } catch {
    return undefined;
  }
}

type ChatQuestionSuggestion = { question: string; context: string; icon: 'idea' | 'evidence' | 'connection' };

function ChatQuestionCards({
  suggestions,
  disabled,
  className = '',
  onSelect,
}: {
  suggestions: ChatQuestionSuggestion[];
  disabled: boolean;
  className?: string;
  onSelect: (question: string) => void;
}) {
  return <div className={`chat-prompts ${className}`.trim()}>{suggestions.map((suggestion) => {
    const Icon = suggestion.icon === 'idea' ? Sparkles : suggestion.icon === 'evidence' ? BookOpen : MessageCircle;
    return <button className="chat-prompt" key={suggestion.title} disabled={disabled} onClick={() => onSelect(suggestion.question)}>
      <span className="chat-prompt-icon"><Icon size={15}/></span>
      <span><strong>{suggestion.question}</strong><small>{suggestion.context}</small></span>
      <ArrowUpRight size={14}/>
    </button>;
  })}</div>;
}

function ChatMarkdown({ text }: { text: string }) {
  const lines = text.replace(/\r/g, '').replace(/\*{3,}/g, '**').split('\n');
  const blocks: ReactNode[] = [];
  const isBlockStart = (line: string) => /^(?:#{1,4}\s+|[-*+]\s+|\d+[.)]\s+|>\s?)/.test(line.trim());

  function inline(value: string, keyPrefix: string): ReactNode[] {
    const parts = value.split(/(\*\*.+?\*\*|__.+?__|`[^`]+`|\*[^*\n]+\*)/g).filter(Boolean);
    return parts.map((part, index) => {
      const key = `${keyPrefix}-${index}`;
      if ((part.startsWith('**') && part.endsWith('**')) || (part.startsWith('__') && part.endsWith('__'))) return <strong key={key}>{part.slice(2, -2)}</strong>;
      if (part.startsWith('`') && part.endsWith('`')) return <code key={key}>{part.slice(1, -1)}</code>;
      if (part.startsWith('*') && part.endsWith('*')) return <em key={key}>{part.slice(1, -1)}</em>;
      return part;
    });
  }

  let index = 0;
  while (index < lines.length) {
    const line = lines[index]?.trim() ?? '';
    if (!line) { index += 1; continue; }
    const heading = line.match(/^(#{1,4})\s+(.+)$/);
    if (heading) {
      blocks.push(<h3 key={`heading-${index}`}>{inline(heading[2] ?? '', `heading-${index}`)}</h3>);
      index += 1;
      continue;
    }
    const listItem = line.match(/^([-*+])\s+(.+)|^(\d+)[.)]\s+(.+)/);
    if (listItem) {
      const ordered = Boolean(listItem[3]);
      const items: string[] = [];
      while (index < lines.length) {
        const match = (lines[index] ?? '').trim().match(/^([-*+])\s+(.+)|^(\d+)[.)]\s+(.+)/);
        if (!match || Boolean(match[3]) !== ordered) break;
        items.push(match[2] ?? match[4] ?? '');
        index += 1;
      }
      const List = ordered ? 'ol' : 'ul';
      blocks.push(<List key={`list-${index}`}>{items.map((item, itemIndex) => <li key={itemIndex}>{inline(item, `list-${index}-${itemIndex}`)}</li>)}</List>);
      continue;
    }
    if (line.startsWith('>')) {
      blocks.push(<blockquote key={`quote-${index}`}>{inline(line.replace(/^>\s?/, ''), `quote-${index}`)}</blockquote>);
      index += 1;
      continue;
    }
    const paragraph = [line];
    index += 1;
    while (index < lines.length && lines[index]?.trim() && !isBlockStart(lines[index] ?? '')) {
      paragraph.push((lines[index] ?? '').trim());
      index += 1;
    }
    blocks.push(<p key={`paragraph-${index}`}>{inline(paragraph.join(' '), `paragraph-${index}`)}</p>);
  }

  return <div className="chat-rich">{blocks}</div>;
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

function VideoPanel({ session }: { session: Session | null }) {
  const [page, setPage] = useState<PageInfo>();
  const [status, setStatus] = useState('Ready when you are.');
  const [busy, setBusy] = useState(false);
  const [apiBase, setApiBase] = useState(configuredApiBase);
  const [activeTab, setActiveTab] = useState<PanelTab>('Summary');
  const [thumbnailFallbacks, setThumbnailFallbacks] = useState<Record<string, number>>({});
  const [transcript, setTranscript] = useState<Segment[]>([]);
  const [transcriptLoaded, setTranscriptLoaded] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [chapter, setChapter] = useState('All chapters');
  const [chatPrompt, setChatPrompt] = useState('');
  const [contentId, setContentId] = useState<string | null>(null);
  const [notes, setNotes] = useState<Array<{ id: string; body: string }>>([]);
  const [noteDraft, setNoteDraft] = useState('');
  const [highlights, setHighlights] = useState<Array<{ id: string; selected_text: string; start_seconds: number | null }>>([]);
  const [chatMessages, setChatMessages] = useState<Array<{ role: 'user' | 'assistant'; body: string }>>([]);
  const [chatQuestionSuggestions, setChatQuestionSuggestions] = useState<ChatQuestionSuggestion[]>([]);
  const [questionSuggestionsLoading, setQuestionSuggestionsLoading] = useState(false);
  const [questionSuggestionsError, setQuestionSuggestionsError] = useState('');
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [chatBusy, setChatBusy] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [summary, setSummary] = useState('');
  const [summaryBusy, setSummaryBusy] = useState(false);
  const [summaryPreparing, setSummaryPreparing] = useState(false);
  const [summaryError, setSummaryError] = useState('');
  const [exporting, setExporting] = useState<ExportDestination | null>(null);
  const [exportNotice, setExportNotice] = useState<{ message: string; url?: string } | null>(null);
  const [guestLocked, setGuestLocked] = useState(false);
  const [importingGuest, setImportingGuest] = useState(false);
  const [apiPermissionRequired, setApiPermissionRequired] = useState(false);
  const transcriptLoadPromise = useRef<Promise<Segment[] | null> | null>(null);
  const transcriptLoadedVideoId = useRef<string | null>(null);
  const questionSuggestionsRequestKey = useRef('');
  const summaryPreparingRef = useRef(false);
  const autoSummaryKey = useRef('');

  useEffect(() => {
    let currentTabId: number | undefined;
    const readCurrentTab = (tabId: number) => {
      currentTabId = tabId;
      void chrome.tabs.get(tabId).then((tab) => {
        const url = tab.url ?? tab.pendingUrl;
        if (url) setPage(classify(url, tab.title ?? ''));
      }).catch(() => undefined);
    };
    void chrome.storage.local.get({ apiBase }).then((stored) => setApiBase(String(stored.apiBase ?? apiBase)));
    void chrome.tabs.query({ active: true, lastFocusedWindow: true }).then(([tab]) => {
      if (tab?.id !== undefined) readCurrentTab(tab.id);
    });
    const onTabActivated = (activeInfo: chrome.tabs.TabActiveInfo) => readCurrentTab(activeInfo.tabId);
    const onTabUpdated = (tabId: number, changeInfo: chrome.tabs.TabChangeInfo, tab: chrome.tabs.Tab) => {
      if (tabId === currentTabId && (changeInfo.url || changeInfo.title)) {
        const url = tab.url ?? tab.pendingUrl;
        if (url) setPage(classify(url, tab.title ?? ''));
      }
    };
    chrome.tabs.onActivated.addListener(onTabActivated);
    chrome.tabs.onUpdated.addListener(onTabUpdated);
    void chrome.storage.session.get('pendingSource').then(async (stored: Record<string, unknown>) => {
      const pendingSource = stored.pendingSource as { url?: string; title?: string; autoProcess?: boolean } | undefined;
      if (!pendingSource) return;
      if (pendingSource.url) setPage(classify(pendingSource.url, pendingSource.title ?? ''));
      await chrome.storage.session.remove('pendingSource');
      if (pendingSource.autoProcess) {
        const { apiBase: savedBase } = await chrome.storage.local.get({ apiBase }) as { apiBase: string };
        setApiBase(savedBase);
        void process(pendingSource.url, savedBase);
      }
    });
    void chrome.storage.local.get('pendingGuestResult').then((stored) => {
      const pending = stored.pendingGuestResult as PendingGuestResult | undefined;
      if (!pending) return;
      setPage(classify(pending.source_url, pending.title));
      setTranscript(pending.transcript);
      transcriptLoadedVideoId.current = youtubeVideoId(pending.source_url);
      setTranscriptLoaded(true);
      setSummary(pending.summary ?? '');
      setStatus('Your free video is ready. Sign in when you want to save or export it.');
    });
    return () => {
      chrome.tabs.onActivated.removeListener(onTabActivated);
      chrome.tabs.onUpdated.removeListener(onTabUpdated);
    };
  }, []);

  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    void (async () => {
      const stored = await chrome.storage.local.get('pendingGuestResult');
      const pending = stored.pendingGuestResult as PendingGuestResult | undefined;
      if (!pending || cancelled) return;
      setImportingGuest(true);
      try {
        const response = await authenticatedFetch(apiBase, '/content/import', {
          method: 'POST',
          body: JSON.stringify({
            source_url: pending.source_url,
            title: pending.title,
            author: pending.author,
            language: pending.language,
            transcript: pending.transcript,
            summary: pending.summary || null,
          }),
        });
        if (!response.ok) throw new Error((await response.json().catch(() => null) as ApiError | null)?.detail ?? `Could not save this video (${response.status}).`);
        const result = await response.json() as { content_id: string };
        if (cancelled) return;
        setPage(classify(pending.source_url, pending.title));
        setTranscript(pending.transcript);
        transcriptLoadedVideoId.current = youtubeVideoId(pending.source_url);
        setTranscriptLoaded(true);
        setSummary(pending.summary ?? '');
        setContentId(result.content_id);
        await chrome.storage.local.remove('pendingGuestResult');
        setStatus('Your video is saved to your Noetix account.');
      } catch (cause) {
        if (!cancelled) setStatus(cause instanceof Error ? cause.message : 'Could not save your guest video.');
      } finally {
        if (!cancelled) setImportingGuest(false);
      }
    })();
    return () => { cancelled = true; };
  }, [session, apiBase]);

  useEffect(() => {
    if (!session || !contentId || importingGuest) return;
    void chrome.storage.local.get('pendingExportIntent').then(async (stored) => {
      const intent = stored.pendingExportIntent as PendingExportIntent | undefined;
      if (!intent || !['obsidian', 'notion'].includes(intent.destination) || !['summary', 'transcript'].includes(intent.contentType)) return;
      await chrome.storage.local.remove('pendingExportIntent');
      void exportContent(intent.destination, intent.contentType);
    });
  }, [session, contentId, importingGuest]);

  useEffect(() => {
    if (!page?.url) return;
    setTranscript([]);
    transcriptLoadedVideoId.current = null;
    setTranscriptLoaded(false);
    setSummary('');
    setSummaryError('');
    setContentId(null);
    setNotes([]);
    setHighlights([]);
    setChatMessages([]);
    setChatQuestionSuggestions([]);
    setQuestionSuggestionsError('');
    setQuestionSuggestionsLoading(false);
    setConversationId(null);
    questionSuggestionsRequestKey.current = '';
  }, [page?.url]);

  useEffect(() => {
    if (!page?.url || page.type !== 'youtube' || summary) return;
    const key = `${apiBase}:${page.url}`;
    if (autoSummaryKey.current === key) return;
    autoSummaryKey.current = key;
    void openSummary();
  }, [page?.url, page?.type, apiBase, summary]);

  useEffect(() => {
    if ((activeTab === 'Transcript' || activeTab === 'Chat') && page?.type === 'youtube' && !transcriptLoaded && !busy) {
      void loadTranscript(page.url, apiBase);
    }
  }, [activeTab, page?.url, page?.type, transcriptLoaded, busy, apiBase]);

  useEffect(() => {
    if (page?.type !== 'youtube' || !transcriptLoaded || !transcript.length) return;
    const videoId = youtubeVideoId(page.url);
    if (!videoId || transcriptLoadedVideoId.current !== videoId) return;
    const requestKey = `${videoId}:${apiBase}`;
    if (questionSuggestionsRequestKey.current === requestKey) return;
    questionSuggestionsRequestKey.current = requestKey;
    void loadChatQuestionSuggestions(page.url, page.title, transcript, apiBase, requestKey);
  }, [page?.url, page?.title, page?.type, apiBase, transcriptLoaded, transcript.length]);

  async function loadSavedContent(videoId: string, base = apiBase): Promise<string | null> {
    const response = await authenticatedFetch(base, `/content/youtube/${videoId}`);
    if (!response.ok) return null;
    const saved = await response.json() as {
      id: string;
      summary?: { text: string } | null;
      notes?: Array<{ id: string; body: string }>;
      highlights?: Array<{ id: string; selected_text: string; start_seconds: number | null }>;
      conversations?: Array<{ id: string }>;
    };
    setContentId(saved.id);
    if (saved.summary?.text) setSummary(saved.summary.text);
    setNotes(saved.notes ?? []);
    setHighlights(saved.highlights ?? []);
    const conversation = saved.conversations?.[0];
    if (conversation) {
      setConversationId(conversation.id);
      const history = await authenticatedFetch(base, `/chat/conversations/${conversation.id}`);
      if (history.ok) {
        const data = await history.json() as { messages: Array<{ role: 'user' | 'assistant'; body: string }> };
        setChatMessages(data.messages);
      }
    }
    return saved.summary?.text ?? null;
  }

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
      const response = await apiFetch(base, '/content/process/stream', {
        method: 'POST',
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
    const videoId = youtubeVideoId(url);
    if (!videoId) { setStatus('Open a YouTube video to load its transcript.'); return null; }
    if (!session) {
      const stored = await chrome.storage.local.get(['guestVideoId', 'pendingGuestResult']);
      const usedVideoId = stored.guestVideoId as string | undefined;
      const pending = stored.pendingGuestResult as PendingGuestResult | undefined;
      if (pending?.source_url && (new URL(pending.source_url).searchParams.get('v') ?? pending.source_url.match(/(?:youtu\.be\/|shorts\/|embed\/)([\w-]{11})/)?.[1]) === videoId) {
        setTranscript(pending.transcript);
        transcriptLoadedVideoId.current = videoId;
        setTranscriptLoaded(true);
        setSummary(pending.summary ?? '');
        setPage((current) => current ? { ...current, title: pending.title } : current);
        setStatus('Your free video is ready. Sign in when you want to save or export it.');
        return pending.transcript;
      }
      if (usedVideoId && usedVideoId !== videoId) {
        setGuestLocked(true);
        setTranscriptLoaded(true);
        setStatus('Your free video is used. Sign in to process and save another video.');
        return null;
      }
      setGuestLocked(false);
    }
    const apiOrigin = `${new URL(base).origin}/*`;
    if (!(await chrome.permissions.contains({ origins: [apiOrigin] }))) {
      setApiPermissionRequired(true);
      setTranscriptLoaded(true);
      setStatus(`Allow Noetix to connect to ${new URL(base).host} to load this video.`);
      return null;
    }
    setApiPermissionRequired(false);
    setTranscript([]); transcriptLoadedVideoId.current = null; setSummary(''); setSummaryError(''); setBusy(true); setStatus('Loading transcript…');
    const loadedSegments: Segment[] = [];
    let completed = false;
    try {
      const response = await apiFetch(base, `/transcripts/youtube/${videoId}/stream`);
      if (!response.ok || !response.body) { const data = await response.json() as ApiError; throw new Error(data.detail ?? data.error?.message ?? `Transcript request failed (${response.status}).`); }
      const reader = response.body.getReader(); const decoder = new TextDecoder(); let buffer = '';
      while (true) {
        const { value, done } = await reader.read(); if (done) break;
        buffer += decoder.decode(value, { stream: true }); const frames = buffer.split('\n\n'); buffer = frames.pop() ?? '';
        for (const frame of frames) {
          const line = frame.split('\n').find((part) => part.startsWith('data: ')); if (!line) continue;
          const event = JSON.parse(line.slice(6)) as { type: string; stage?: string; message?: string; segments?: Segment[]; data?: { content_id?: string; language?: string; segment_count?: number; title?: string } };
          if (event.type === 'stage') setStatus(event.message ?? 'Loading transcript…');
          else if (event.type === 'error') throw new Error(event.message ?? 'Transcript request failed.');
          else if (event.type === 'chunk') {
            const nextSegments = event.segments ?? [];
            loadedSegments.push(...nextSegments);
            setTranscript((previous) => [...previous, ...nextSegments]);
          }
          else if (event.type === 'result') {
            completed = true;
            transcriptLoadedVideoId.current = videoId;
            setTranscriptLoaded(true);
            if (event.data?.content_id) setContentId(event.data.content_id);
            if (session) void loadSavedContent(videoId, base);
            else {
              const guestResult: PendingGuestResult = {
                source_url: url,
                title: event.data?.title ?? page?.title ?? 'YouTube video',
                language: event.data?.language,
                transcript: loadedSegments,
              };
              await chrome.storage.local.set({ guestVideoId: videoId, pendingGuestResult: guestResult });
            }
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

  async function loadChatQuestionSuggestions(url: string, title: string, sourceTranscript: Segment[], base: string, requestKey: string) {
    const videoId = youtubeVideoId(url);
    if (!videoId) return;
    const storageKey = `noetixChatQuestionSuggestions.v3.${videoId}`;
    const iconChoices: ChatQuestionSuggestion['icon'][] = ['idea', 'evidence', 'connection'];
    const validSuggestions = (value: unknown): value is ChatQuestionSuggestion[] => Array.isArray(value)
      && value.length === 3
      && value.every((item) => item && typeof item.question === 'string' && /[?؟？]$/.test(item.question) && typeof item.context === 'string');

    setQuestionSuggestionsLoading(true);
    setQuestionSuggestionsError('');
    try {
      const stored = await chrome.storage.local.get(storageKey);
      const cached = stored[storageKey];
      if (validSuggestions(cached)) {
        if (questionSuggestionsRequestKey.current === requestKey) setChatQuestionSuggestions(cached);
        return;
      }

      const response = await apiFetch(base, '/summaries/questions', {
        method: 'POST',
        body: JSON.stringify({
          video_title: displayVideoTitle(title),
          transcript: sourceTranscript.map(({ text, start_seconds }) => ({ text, start_seconds })),
        }),
      });
      const result = await response.json().catch(() => null) as { detail?: string; questions?: Array<{ question?: string; context?: string }> } | null;
      if (!response.ok || !result?.questions) throw new Error(result?.detail ?? `Question suggestions failed (${response.status}).`);
      const suggestions = result.questions.slice(0, 3).map((item, index) => ({
        question: String(item.question ?? '').trim(),
        context: String(item.context ?? '').trim(),
        icon: iconChoices[index]!,
      }));
      if (!validSuggestions(suggestions)) throw new Error('The video assistant returned incomplete question suggestions.');
      if (questionSuggestionsRequestKey.current !== requestKey) return;
      setChatQuestionSuggestions(suggestions);
      await chrome.storage.local.set({ [storageKey]: suggestions });
    } catch (error) {
      if (questionSuggestionsRequestKey.current === requestKey) {
        setQuestionSuggestionsError(error instanceof Error ? error.message : 'Could not suggest questions for this video.');
      }
    } finally {
      if (questionSuggestionsRequestKey.current === requestKey) setQuestionSuggestionsLoading(false);
    }
  }

  async function generateSummary(sourceTranscript = transcript, forceRegenerate = false) {
    if (!page || !sourceTranscript.length || summaryBusy) return;
    setSummary(''); setSummaryError(''); setSummaryBusy(true);
    let generatedSummary = '';
    try {
      const response = await apiFetch(apiBase, '/summaries/stream', {
        method: 'POST',
        body: JSON.stringify({ video_title: displayVideoTitle(page.title), source_url: page.url, summary_type: 'detailed', force_regenerate: forceRegenerate, transcript: sourceTranscript.map(({ text, start_seconds }) => ({ text, start_seconds })) }),
      });
      if (!response.ok || !response.body) {
        const detail = await response.json().catch(() => null) as ApiError | null;
        throw new Error(detail?.detail ?? detail?.error?.message ?? `Summary request failed (${response.status}).`);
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
          if (event.type === 'delta' && event.text) {
            generatedSummary += event.text;
            setSummary((previous) => previous + event.text);
          }
          else if (event.type === 'error') throw new Error(event.message ?? 'Summary generation failed.');
        }
      }
      if (!session && generatedSummary.trim()) {
        const stored = await chrome.storage.local.get('pendingGuestResult');
        const pending = stored.pendingGuestResult as PendingGuestResult | undefined;
        if (pending) await chrome.storage.local.set({ pendingGuestResult: { ...pending, summary: generatedSummary.trim() } });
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
      const videoId = youtubeVideoId(page.url);
      let hasSavedSummary = false;
      if (videoId && session) {
        const savedSummary = await loadSavedContent(videoId, apiBase);
        if (savedSummary) {
          setSummary(savedSummary);
          hasSavedSummary = true;
        }
      }
      const transcriptForSummary = transcriptLoadPromise.current
        ? await transcriptLoadPromise.current
        : transcript.length ? transcript : await loadTranscript(page.url, apiBase);
      if (!transcriptForSummary?.length) {
        if (!hasSavedSummary) setSummaryError('We couldn’t create a summary for this video. Captions may be unavailable, or the video service may be temporarily unreachable.');
        return;
      }
      if (!hasSavedSummary) await generateSummary(transcriptForSummary);
    } finally {
      summaryPreparingRef.current = false;
      setSummaryPreparing(false);
    }
  }

  async function saveNote() {
    if (!contentId || !noteDraft.trim()) return;
    try {
      const response = await authenticatedFetch(apiBase, `/content/${contentId}/notes`, { method: 'POST', body: JSON.stringify({ body: noteDraft.trim() }) });
      if (!response.ok) throw new Error((await response.json().catch(() => null) as ApiError | null)?.detail ?? `Could not save note (${response.status}).`);
      const saved = await response.json() as { id: string; body: string };
      setNotes((current) => [...current, saved]);
      setNoteDraft('');
    } catch (error) { setStatus(error instanceof Error ? error.message : 'Could not save note.'); }
  }

  async function deleteNote(noteId: string) {
    try {
      const response = await authenticatedFetch(apiBase, `/content/notes/${noteId}`, { method: 'DELETE' });
      if (!response.ok) throw new Error(`Could not delete note (${response.status}).`);
      setNotes((current) => current.filter((note) => note.id !== noteId));
    } catch (error) { setStatus(error instanceof Error ? error.message : 'Could not delete note.'); }
  }

  async function saveHighlight(segment: Segment) {
    if (!contentId) return;
    try {
      const response = await authenticatedFetch(apiBase, `/content/${contentId}/highlights`, {
        method: 'POST', body: JSON.stringify({ selected_text: segment.text, start_seconds: segment.start_seconds }),
      });
      if (!response.ok) throw new Error(`Could not save highlight (${response.status}).`);
      const saved = await response.json() as { id: string };
      setHighlights((current) => [...current, { id: saved.id, selected_text: segment.text, start_seconds: segment.start_seconds }]);
      setStatus('Highlight saved.');
    } catch (error) { setStatus(error instanceof Error ? error.message : 'Could not save highlight.'); }
  }

  async function deleteHighlight(highlightId: string) {
    try {
      const response = await authenticatedFetch(apiBase, `/content/highlights/${highlightId}`, { method: 'DELETE' });
      if (!response.ok) throw new Error(`Could not delete highlight (${response.status}).`);
      setHighlights((current) => current.filter((row) => row.id !== highlightId));
    } catch (error) { setStatus(error instanceof Error ? error.message : 'Could not delete highlight.'); }
  }

  async function sendChatMessage(body = chatPrompt) {
    const text = body.trim();
    if (!contentId || !text || chatBusy) return;
    setChatBusy(true);
    setChatPrompt('');
    try {
      const response = await authenticatedFetch(apiBase, `/chat/${contentId}/messages`, {
        method: 'POST', body: JSON.stringify({ conversation_id: conversationId, body: text }),
      });
      if (!response.ok) throw new Error((await response.json().catch(() => null) as ApiError | null)?.detail ?? `Chat request failed (${response.status}).`);
      const result = await response.json() as { conversation_id: string; user_message: string; assistant_message: string };
      setConversationId(result.conversation_id);
      setChatMessages((current) => [...current, { role: 'user', body: result.user_message }, { role: 'assistant', body: result.assistant_message }]);
    } catch (error) { setStatus(error instanceof Error ? error.message : 'Could not send your message.'); }
    finally { setChatBusy(false); }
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
    if (!session) {
      await chrome.storage.local.set({ pendingExportIntent: { destination, contentType } satisfies PendingExportIntent });
      const signInUrl = new URL('/login', `${noetixWebBase}/`);
      signInUrl.searchParams.set('handoff', '1');
      signInUrl.searchParams.set('destination', destination);
      signInUrl.searchParams.set('contentType', contentType);
      await chrome.tabs.create({ url: signInUrl.toString() });
      setExportNotice({ message: 'Sign in in the Noetix tab. Your video will be saved and the export will resume automatically.' });
      return;
    }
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
        if (!contentId) throw new Error('Load this video transcript before exporting.');
        const response = await authenticatedFetch(apiBase, '/exports/notion', {
          method: 'POST', body: JSON.stringify({ content_id: contentId, content_type: contentType }),
        });
        const result = await response.json().catch(() => null) as { page_url?: string; detail?: string; error?: { message?: string } } | null;
        if (!response.ok || !result?.page_url) {
          throw new Error(result?.detail ?? result?.error?.message ?? `Notion export failed (${response.status}).`);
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
  const currentVideoId = youtubeVideoId(page?.url);
  const thumbnailVariant = currentVideoId ? (thumbnailFallbacks[currentVideoId] ?? 0) : 2;
  const currentVideoThumbnail = currentVideoId && thumbnailVariant < 2
    ? `https://i.ytimg.com/vi/${currentVideoId}/${thumbnailVariant === 0 ? 'maxresdefault' : 'hqdefault'}.jpg`
    : videoPreview;
  const showStatusCard = apiPermissionRequired || status.startsWith('API:') || (activeTab === 'Transcript' && !busy && /failed|could not|unavailable|used|denied|error/i.test(status));
  return <main className="shell">
    <header className="topbar"><div className="brand-line"><span className="brand-wordmark"><img src={brandWordmark} alt="Noetix"/></span><span className="topbar-context">{activeTab}</span></div><div className="topbar-tools"><button className="icon-button" title="API settings" onClick={() => setStatus(`API: ${apiBase}`)}><Settings2 size={17}/></button><button className="profile-button" title={session ? `Account: ${session.user.email || 'Noetix'}` : 'Sign in to save and export'} onClick={() => { if (session) { setSettingsOpen(true); return; } const loginUrl = new URL('/login', `${noetixWebBase}/`); loginUrl.searchParams.set('handoff', '1'); void chrome.tabs.create({ url: loginUrl.toString() }); }}>{session ? (session.user.email?.[0]?.toUpperCase() || 'N') : <LockKeyhole size={16}/>}</button></div></header>
    <nav className="tabs" aria-label="Video sections">{(['Summary', 'Transcript', 'Notes', 'Chat'] as PanelTab[]).map((tab) => { const Icon = tab === 'Summary' ? FileText : tab === 'Transcript' ? ListVideo : tab === 'Notes' ? StickyNote : MessageCircle; return <button key={tab} className={activeTab === tab ? 'tab active' : 'tab'} onClick={() => tab === 'Summary' ? void openSummary() : setActiveTab(tab)}><Icon size={14}/>{tab}</button>; })}</nav>
    {activeTab === 'Summary' ? <section className="video-card"><div className="video-thumb"><img src={currentVideoThumbnail} alt={page ? `Thumbnail for ${displayVideoTitle(page.title)}` : 'YouTube video thumbnail'} onError={() => { if (currentVideoId) setThumbnailFallbacks((current) => { const failedCount = current[currentVideoId] ?? 0; return failedCount < 2 ? { ...current, [currentVideoId]: failedCount + 1 } : current; }); }}/><span className="video-source"><Play size={12} fill="currentColor"/> YouTube</span></div><div className="video-info"><h1>{page ? displayVideoTitle(page.title) : 'Open a YouTube video'}</h1><div className="video-meta"><span>{page ? (page.url.match(/^https?:\/\/([^/]+)/)?.[1]?.replace(/^www\./, '') ?? 'YouTube video') : 'YouTube video'}</span><span>•</span><span>{busy ? 'Processing video…' : page ? 'Ready to explore' : 'Open a video to get started'}</span></div></div></section> : activeTab === 'Chat' ? <section className="chat-video-context"><img src={currentVideoThumbnail} alt=""/><div><span>ABOUT THIS VIDEO</span><strong title={page ? displayVideoTitle(page.title) : 'Open a YouTube video'}>{page ? displayVideoTitle(page.title) : 'Open a YouTube video'}</strong></div><small>{transcript.length ? `${transcript.length} sections` : busy ? 'Getting ready' : 'YouTube'}</small></section> : <div className="video-context"><span className="sync-dot"/>{page ? displayVideoTitle(page.title) : 'Open a YouTube video'}<span className="context-status">{busy ? 'Processing…' : transcript.length ? `${transcript.length} transcript sections` : 'YouTube'}</span></div>}
    {exportNotice && <div className="export-notice" role="status">{exportNotice.message}{exportNotice.url && <a href={exportNotice.url} target="_blank" rel="noreferrer">Open page</a>}</div>}
    {activeTab === 'Transcript' && <>
      <div className="transcript-tools"><label className="search-box"><Search size={15}/><input aria-label="Search transcript" placeholder="Search transcript" value={searchTerm} onChange={(event) => setSearchTerm(event.target.value)}/>{searchTerm && <button onClick={() => setSearchTerm('')}>×</button>}</label><ExportMenu contentType="transcript" disabled={!transcript.length} exporting={exporting} onExport={exportContent}/></div>
      <div className="chapter-row"><button onClick={() => setChapter(chapter === 'All chapters' ? 'Chapter 1' : 'All chapters')}>{chapter}<ChevronDown size={14}/></button><button className="tool-button" onClick={() => {setTranscript([]);setTranscriptLoaded(false);}} title="Reload transcript"><RotateCw size={14}/></button></div>
    </>}
    {showStatusCard && <section className="status-card"><span className="status-dot" />{apiPermissionRequired ? 'Allow Noetix to connect to the video service.' : status}{apiPermissionRequired && <button className="permission-action" onClick={() => void ensureOriginPermission(apiBase).then(() => { if (page) { setApiPermissionRequired(false); setTranscriptLoaded(false); void openSummary(); } }).catch((cause) => setStatus(cause instanceof Error ? cause.message : 'API access was not granted.'))}>Allow access</button>}</section>}
    <section className={`content-view ${activeTab.toLowerCase()}`}>
      {activeTab === 'Transcript' ? shownTranscript.length ? shownTranscript.map((segment, index) => <article className="segment" key={`${segment.start_seconds}-${index}`}><time><Play size={10} fill="currentColor"/>{new Date(segment.start_seconds * 1000).toISOString().slice(14, 19)}</time><p>{segment.text}</p><button className="segment-highlight" title="Save this passage as a highlight" onClick={() => void saveHighlight(segment)}><Sparkles size={12}/>Highlight</button></article>) : <div className="empty"><BookOpen size={24}/><h2>{transcriptLoaded ? 'Transcript unavailable' : 'Transcript will appear here'}</h2><p>{transcriptLoaded ? 'This video doesn’t have an accessible transcript yet.' : 'Your video is being prepared.'}</p></div>
       : activeTab === 'Summary' ? <div className="summary-live">
          <div className="summary-heading"><div><div className="eyebrow">VIDEO INSIGHTS</div><h2>Summary</h2></div></div>
          <p className="summary-intro">A detailed, transcript-grounded guide to the full video.</p>
          {summaryPreparing && !transcript.length ? <div className="summary-placeholder is-loading"><span className="button-spinner"/><strong>Preparing your video summary…</strong><span>We’re gathering the key ideas and organizing them for you.</span></div> : !transcript.length ? <div className="empty summary-empty"><BookOpen size={23}/><h2>Summary unavailable</h2><p>{summaryError || (guestLocked ? 'Sign in to summarize another video.' : page?.type === 'youtube' ? 'We couldn’t create a summary for this video. Try again in a moment.' : 'Open a YouTube video to create a summary.')}</p></div> : <>
            <div className="summary-actions"><div className="summary-action-buttons">{summary && <ExportMenu contentType="summary" disabled={summaryBusy || summaryPreparing} exporting={exporting} onExport={exportContent}/>}<button className="primary-action" onClick={() => void generateSummary(transcript, Boolean(summary))} disabled={summaryBusy || summaryPreparing}>{summaryBusy || summaryPreparing ? <><span className="button-spinner"/>{summaryPreparing ? 'Preparing…' : 'Generating…'}</> : summary ? <><RefreshCw size={13}/>Regenerate</> : <><WandSparkles size={14}/>Generate detailed summary</>}</button></div></div>
            {summaryError && <div className="summary-error" role="alert"><strong>Couldn’t generate summary</strong><span>{summaryError}</span><small>Check LLM_PROVIDER and the matching API key in apps/backend/.env, then restart the API.</small></div>}
            {summary ? <SummaryMarkdown text={summary}/>: !summaryBusy && !summaryError ? <div className="summary-placeholder"><Sparkles size={20}/><strong>Your video summary will appear here</strong><span>The configured provider streams the result as it writes. You can switch providers in the backend configuration.</span></div> : null}
            {summaryBusy && !summary && <div className="summary-placeholder is-loading"><span className="button-spinner"/><strong>Writing your summary…</strong><span>Turning the video’s key ideas into clear notes.</span></div>}
            {summaryBusy && summary && <div className="stream-indicator"><span className="pulse"/>Writing summary…</div>}
            {!!summary && (questionSuggestionsLoading || !!chatQuestionSuggestions.length || !!questionSuggestionsError) && <section className="summary-questions"><div><span>BASED ON THIS VIDEO</span><h3>Questions to explore</h3></div>{chatQuestionSuggestions.length ? <ChatQuestionCards suggestions={chatQuestionSuggestions} disabled={!contentId || chatBusy} className="summary-question-list" onSelect={(question) => { setActiveTab('Chat'); void sendChatMessage(question); }}/>: <p className="question-suggestions-status">{questionSuggestionsLoading ? 'Finding questions from the video…' : questionSuggestionsError || 'No question suggestions are available right now.'}</p>}</section>}
          </>}
       </div>
       : activeTab === 'Notes' ? <>
          <form className="note-compose" onSubmit={(event) => { event.preventDefault(); void saveNote(); }}><textarea className="note-input" placeholder="Write a note about this video…" value={noteDraft} onChange={(event) => setNoteDraft(event.target.value)}/><button className="primary-action" type="submit" disabled={!contentId || !noteDraft.trim()}><StickyNote size={13}/>Save note</button></form>
          <h2 className="section-heading">Highlights <span>{highlights.length}</span></h2>
          {highlights.length ? highlights.map((highlight) => <article className="saved-item highlight-item" key={highlight.id}><p><span>{highlight.start_seconds !== null ? timestamp(highlight.start_seconds) : 'Saved passage'}</span>{highlight.selected_text}</p><button aria-label="Delete highlight" onClick={() => void deleteHighlight(highlight.id)}><Trash2 size={13}/></button></article>) : <div className="empty compact-empty"><Sparkles size={21}/><h2>No highlights yet</h2><p>Use Highlight on a transcript passage to save it here.</p></div>}
          <h2 className="section-heading">Notes <span>{notes.length}</span></h2>
          {notes.length ? notes.map((note) => <article className="saved-item" key={note.id}><p>{note.body}</p><button aria-label="Delete note" onClick={() => void deleteNote(note.id)}><Trash2 size={13}/></button></article>) : <p className="settings-help">Your notes will be saved with this video.</p>}
        </>
       : <div className="chat-stage">
          {!chatMessages.length && <div className="chat-welcome"><div className="chat-welcome-icon"><MessageCircle size={22}/><Sparkles size={12}/></div><span className="chat-kicker">YOUR VIDEO COMPANION</span><h2>What would you like to explore?</h2><p>Ask about an idea, example, or moment from this video.</p>{chatQuestionSuggestions.length ? <ChatQuestionCards suggestions={chatQuestionSuggestions} disabled={!contentId || chatBusy} onSelect={(question) => void sendChatMessage(question)}/> : <div className="chat-suggestions-empty">{questionSuggestionsLoading ? <span className="button-spinner"/> : <Sparkles size={14}/>}<span>{questionSuggestionsLoading ? 'Finding specific questions from the video…' : questionSuggestionsError || 'No question suggestions are available right now.'}</span></div>}</div>}
          {!!chatMessages.length && <div className="chat-history">{chatMessages.map((message, index) => <article className={message.role === 'user' ? 'chat-message user' : 'chat-message assistant'} key={index}><span>{message.role === 'user' ? 'You' : 'Noetix'}</span>{message.role === 'assistant' ? <ChatMarkdown text={message.body}/> : <p>{message.body}</p>}</article>)}{chatBusy && <article className="chat-message assistant"><span>Noetix</span><p className="chat-thinking">Thinking…</p></article>}{!!chatQuestionSuggestions.length && <section className="chat-followups"><span>QUESTIONS FROM THIS VIDEO</span><ChatQuestionCards suggestions={chatQuestionSuggestions} disabled={!contentId || chatBusy} className="chat-followup-cards" onSelect={(question) => void sendChatMessage(question)}/></section>}</div>}
          <form className="chat-input" onSubmit={(event) => { event.preventDefault(); void sendChatMessage(); }}><span className="chat-input-icon"><Sparkles size={15}/></span><input aria-label="Ask about this video" placeholder="Ask a question about the video…" value={chatPrompt} onChange={(event)=>setChatPrompt(event.target.value)} disabled={!contentId || chatBusy}/><button aria-label="Send message" disabled={!contentId || !chatPrompt.trim() || chatBusy}><Send size={14}/></button></form><p className="chat-helper">Answers are grounded in this video’s transcript.</p>
        </div>}
    </section>
    <footer className="footer"><div className="footer-actions"><ExportMenu contentType={activeTab === 'Transcript' ? 'transcript' : 'summary'} disabled={activeTab === 'Notes' || (activeTab === 'Transcript' ? !transcript.length : !summary)} exporting={exporting} onExport={exportContent}/><button className="footer-save" disabled={!contentId || (activeTab === 'Notes' && !noteDraft.trim())} onClick={() => activeTab === 'Notes' ? void saveNote() : setActiveTab('Notes')}><StickyNote size={14}/>{activeTab === 'Notes' ? 'Save note' : 'Save'}</button></div><span className="footer-state">{session ? (importingGuest ? 'Saving to account…' : 'Saved to account') : guestLocked ? 'Free video used' : 'One free video · Sign in to save'}</span></footer>
    {settingsOpen && session && <AccountSettings apiBase={apiBase} session={session} onClose={() => setSettingsOpen(false)}/>}
  </main>;
}

export function SidePanel() {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    async function applyExternalSession(value: unknown) {
      const pending = value as { accessToken?: unknown; refreshToken?: unknown } | undefined;
      if (typeof pending?.accessToken !== 'string' || typeof pending.refreshToken !== 'string') return false;
      const result = await supabase.auth.setSession({ access_token: pending.accessToken, refresh_token: pending.refreshToken });
      if (result.error) return false;
      setSession(result.data.session);
      await chrome.storage.local.remove('pendingAuthSession');
      return true;
    }
    void (async () => {
      const [authState, stored] = await Promise.all([supabase.auth.getSession(), chrome.storage.local.get('pendingAuthSession')]);
      const applied = await applyExternalSession(stored.pendingAuthSession);
      if (!applied) setSession(authState.data.session);
      setReady(true);
    })();
    const onStorageChanged = (changes: Record<string, chrome.storage.StorageChange>, areaName: string) => {
      if (areaName === 'local' && changes.pendingAuthSession?.newValue) void applyExternalSession(changes.pendingAuthSession.newValue);
    };
    chrome.storage.onChanged.addListener(onStorageChanged);
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      setReady(true);
    });
    return () => { subscription.unsubscribe(); chrome.storage.onChanged.removeListener(onStorageChanged); };
  }, []);
  if (!ready) return <main className="auth-loading"><span className="button-spinner"/><span>Loading your account…</span></main>;
  return <VideoPanel session={session}/>;
}
