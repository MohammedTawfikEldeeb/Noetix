import { useEffect, useRef, useState, type ReactNode } from 'react';
import { BookOpen, Sparkles, Search, Download, FileText, ListVideo, MessageCircle, StickyNote, RotateCw, Play, ChevronDown, RefreshCw, WandSparkles, ExternalLink, Settings2, Send, Trash2, LockKeyhole, ArrowUpRight, Check, CircleUserRound } from 'lucide-react';
import type { Session } from '@supabase/supabase-js';
import { AccountSettings } from './AccountSettings';
import { WebPagePanel } from './WebPagePanel';
import { SummaryResponseCard } from './SummaryResponse';
import { ChatMessageRow, ChatThinkingRow } from './ChatMessage';
import { apiFetch, authenticatedFetch, configuredApiBase, ensureOriginPermission, supabase } from './auth';
import { readCachedVideo, removeCachedUser, writeCachedVideo, type CachedVideoSnapshot } from './videoCache';
import { clearOutputLanguage, getOutputLanguage, saveOutputLanguage } from './preferences';
import brandWordmark from '../../../../assets/fullword_notix_withoutbackground.png';
import brandMark from '../../../../assets/n_icon_withoutbackground.png';
import videoPreview from '../../../../assets/youtube-learning-thumbnail.png';

const noetixWebBase = ((import.meta.env.VITE_NOETIX_WEB_URL as string | undefined) || 'http://localhost:5173').replace(/\/$/, '');
type PendingGuestResult = { source_url: string; title: string; author?: string | null; language?: string | null; transcript: Segment[]; summary?: string };
type PendingExportIntent = { destination: ExportDestination; contentType: ExportContentType };
type VideoNote = { id: string; body: string; start_seconds: number | null; source_text?: string | null; instruction?: string | null; created_at?: string };

type PageInfo = { url: string; title: string; type: 'youtube' | 'webpage' | 'unsupported' };
type ApiError = { detail?: string; error?: { code?: string; message?: string; retryable?: boolean } };
type ProcessResult = { transcript_status?: string; warnings?: string[]; content?: string };
type PanelTab = 'Summary' | 'Transcript' | 'Notes' | 'Chat';
type Segment = { text: string; start_seconds: number; duration_seconds?: number | null };
type ExportDestination = 'obsidian' | 'notion';
type ExportContentType = 'summary' | 'transcript';

function summaryCacheKey(summaryType: string, language: string) {
  return `${summaryType}:${language || 'auto'}`;
}

function emptyVideoSnapshot(videoId: string, title: string): CachedVideoSnapshot {
  return { videoId, contentId: null, title, transcript: [], summaries: {}, notes: [], highlights: [], conversations: [], chatHistories: {}, suggestions: {}, updatedAt: Date.now(), lastAccessedAt: Date.now() };
}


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

function transcriptContextAt(seconds: number | null, segments: Segment[]) {
  if (seconds === null || !segments.length) return '';
  const nearestIndex = segments.reduce((nearest, segment, index) =>
    Math.abs(segment.start_seconds - seconds) < Math.abs(segments[nearest]!.start_seconds - seconds) ? index : nearest, 0);
  const nearby = segments.slice(Math.max(0, nearestIndex - 2), Math.min(segments.length, nearestIndex + 3));
  return nearby.map(({ text }) => text.trim()).filter(Boolean).join(' ').slice(0, 2_000);
}

function normalizeSuggestedQuestion(question: string) {
  return question.toLocaleLowerCase().replace(/[?؟？，،,.!؛:]/g, '').replace(/\s+/g, ' ').trim();
}

function containsArabic(text: string) {
  return /[\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff]/.test(text);
}

function timestampSeconds(value: string) {
  const parts = value.split(':').map(Number);
  if (parts.some((part) => !Number.isInteger(part) || part < 0) || parts[parts.length - 1]! >= 60) return null;
  if (parts.length === 2) return parts[0]! * 60 + parts[1]!;
  if (parts.length === 3 && parts[1]! < 60) return parts[0]! * 3600 + parts[1]! * 60 + parts[2]!;
  return null;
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
    const direction = containsArabic(`${suggestion.question} ${suggestion.context}`) ? 'rtl' : 'ltr';
    return <button className="chat-prompt" dir={direction} key={suggestion.question} disabled={disabled} onClick={() => onSelect(suggestion.question)}>
      <span className="chat-prompt-icon"><Icon size={15}/></span>
      <span><strong>{suggestion.question}</strong><small>{suggestion.context}</small></span>
      <ArrowUpRight size={14}/>
    </button>;
  })}</div>;
}

function ChatMarkdown({ text, onTimestamp }: { text: string; onTimestamp: (seconds: number) => void }) {
  const isArabic = containsArabic(text);
  const lines = text.replace(/\r/g, '').replace(/\*{3,}/g, '**').split('\n');
  const blocks: ReactNode[] = [];
  const isBlockStart = (line: string) => /^(?:#{1,4}\s+|[-*+]\s+|\d+[.)]\s+|>\s?)/.test(line.trim());
  const timestampPattern = /(【\d{1,3}:\d{2}(?::\d{2})?】|\[\d{1,3}:\d{2}(?::\d{2})?\])/g;

  function textWithTimestamps(value: string, keyPrefix: string): ReactNode[] {
    return value.split(timestampPattern).filter(Boolean).map((part, partIndex) => {
      const match = part.match(/^[【\[]((?:\d{1,3}:)?\d{1,3}:\d{2})[】\]]$/);
      const seconds = match ? timestampSeconds(match[1]!) : null;
      if (match && seconds !== null) {
        const label = `【${match[1]}】`;
        return <button key={`${keyPrefix}-time-${partIndex}`} className="chat-timestamp" type="button" title={`Jump to ${label}`} onClick={() => onTimestamp(seconds)}>{label}</button>;
      }
      return part;
    });
  }

  function inline(value: string, keyPrefix: string): ReactNode[] {
    const parts = value.split(/(\*\*.+?\*\*|__.+?__|`[^`]+`|\*[^*\n]+\*)/g).filter(Boolean);
    return parts.flatMap((part, index) => {
      const key = `${keyPrefix}-${index}`;
      if ((part.startsWith('**') && part.endsWith('**')) || (part.startsWith('__') && part.endsWith('__'))) return <strong key={key}>{textWithTimestamps(part.slice(2, -2), key)}</strong>;
      if (part.startsWith('`') && part.endsWith('`')) return <code key={key}>{part.slice(1, -1)}</code>;
      if (part.startsWith('*') && part.endsWith('*')) return <em key={key}>{textWithTimestamps(part.slice(1, -1), key)}</em>;
      return textWithTimestamps(part, key);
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

  return <div className={`chat-rich${isArabic ? ' is-rtl' : ''}`} dir={isArabic ? 'rtl' : 'ltr'} lang={isArabic ? 'ar' : undefined}>{blocks}</div>;
}

function ExportMenu({ contentType, disabled, exporting, onExport }: {
  contentType: ExportContentType;
  disabled: boolean;
  exporting: ExportDestination | null;
  onExport: (destination: ExportDestination, contentType: ExportContentType) => void;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const [placement, setPlacement] = useState<'bottom-left' | 'bottom-right' | 'top-left' | 'top-right'>('bottom-left');

  useEffect(() => {
    if (!isOpen) return;

    const handleClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || !menuRef.current) return;
    const rect = menuRef.current.getBoundingClientRect();
    const dropdownWidth = 195;
    const spaceRight = window.innerWidth - rect.left;
    const spaceBottom = window.innerHeight - rect.bottom;

    const isHorizontalRight = spaceRight < dropdownWidth;
    const isVerticalTop = spaceBottom < 135 && rect.top > 135;

    if (isVerticalTop) {
      setPlacement(isHorizontalRight ? 'top-right' : 'top-left');
    } else {
      setPlacement(isHorizontalRight ? 'bottom-right' : 'bottom-left');
    }
  }, [isOpen]);

  return (
    <div className="export-menu" ref={menuRef}>
      <button
        className="export-trigger"
        type="button"
        aria-expanded={isOpen}
        onClick={() => setIsOpen((open) => !open)}
        disabled={disabled || exporting !== null}
        title="Export options"
      >
        {exporting ? <span className="export-spinner" /> : <Download size={13} />}
        <span>{exporting ? 'Exporting…' : 'Export'}</span>
        <ChevronDown size={12} className={`export-chevron ${isOpen ? 'is-open' : ''}`} />
      </button>

      {isOpen && (
        <div className={`export-options placement-${placement}`} role="menu" aria-label="Export options">
          <div className="export-menu-header">Export to</div>
          <button
            type="button"
            className="export-option-item"
            role="menuitem"
            onClick={() => {
              setIsOpen(false);
              onExport('obsidian', contentType);
            }}
            disabled={exporting !== null}
          >
            <div className="export-icon-wrap obsidian">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5" />
              </svg>
            </div>
            <div className="export-text-wrap">
              <span className="export-option-title">Obsidian</span>
              <span className="export-option-desc">Markdown (.md)</span>
            </div>
          </button>

          <button
            type="button"
            className="export-option-item"
            role="menuitem"
            onClick={() => {
              setIsOpen(false);
              onExport('notion', contentType);
            }}
            disabled={exporting !== null}
          >
            <div className="export-icon-wrap notion">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor">
                <path d="M4.459 4.208c.746.606 1.026.56 2.428.466l13.215-.793c.28 0 .047-.28-.046-.326L17.86 1.55c-.42-.326-.98-.7-2.053-.606L3.107 1.97c-.466.046-.56.326-.373.513l1.725 1.725zm.84 3.73v13.57c0 .746.42 1.026 1.213.98l13.495-.793c.793-.047.886-.606.886-1.166V7.054c0-.56-.28-.84-.746-.793l-14.1 1.026c-.513.047-.748.28-.748.651zm12.368 1.4c.093.42 0 .84-.42.886l-.7.14v8.396c-.466.28-.933.42-1.353.42-.7 0-.933-.233-1.493-.933l-4.293-6.577v6.623l1.4.327c.093.42 0 .84-.42.886l-3.266.187c-.093-.42 0-.84.42-.886l.84-.187V9.76l-1.073-.14c-.093-.42 0-.84.42-.886l3.406-.233 4.48 6.717V9.434l-1.073-.14c-.094-.42 0-.84.42-.886l3.266-.187z" />
              </svg>
            </div>
            <div className="export-text-wrap">
              <span className="export-option-title">Notion</span>
              <span className="export-option-desc">Save to workspace</span>
            </div>
          </button>
        </div>
      )}
    </div>
  );
}

function SummaryMarkdown({ text, onTimestamp, onRegenerate }: { text: string; onTimestamp?: (seconds: number) => void; onRegenerate?: () => void }) {
  return <SummaryResponseCard type="video" text={text} onTimestamp={onTimestamp} onRegenerate={onRegenerate} />;
}

function classify(url: string, title: string): PageInfo {
  try {
    const parsed = new URL(url);
    const youtube = parsed.hostname === 'youtube.com' || parsed.hostname.endsWith('.youtube.com') || parsed.hostname === 'youtu.be';
    const type = youtube ? 'youtube' : parsed.protocol === 'http:' || parsed.protocol === 'https:' ? 'webpage' : 'unsupported';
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
  const [isScrolled, setIsScrolled] = useState(false);
  const [thumbnailFallbacks, setThumbnailFallbacks] = useState<Record<string, number>>({});
  const [transcript, setTranscript] = useState<Segment[]>([]);
  const [transcriptLoaded, setTranscriptLoaded] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [chapter, setChapter] = useState('All chapters');
  const [chatPrompt, setChatPrompt] = useState('');
  const [contentId, setContentId] = useState<string | null>(null);
  const [notes, setNotes] = useState<VideoNote[]>([]);
  const [noteDraft, setNoteDraft] = useState('');
  const [noteDraftSource, setNoteDraftSource] = useState<'ai' | 'manual'>('manual');
  const [noteEditorOpen, setNoteEditorOpen] = useState(true);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [noteInstruction, setNoteInstruction] = useState('');
  const [noteStartSeconds, setNoteStartSeconds] = useState<number | null>(null);
  const [currentVideoSeconds, setCurrentVideoSeconds] = useState<number | null>(null);
  const [noteTranscriptContext, setNoteTranscriptContext] = useState('');
  const [noteError, setNoteError] = useState('');
  const [aiNoteBusy, setAiNoteBusy] = useState(false);
  const [noteSaveBusy, setNoteSaveBusy] = useState(false);
  const noteDraftRef = useRef(noteDraft);
  noteDraftRef.current = noteDraft;
  const [noteDraftTrigger, setNoteDraftTrigger] = useState(0);
  const [highlights, setHighlights] = useState<Array<{ id: string; selected_text: string; start_seconds: number | null }>>([]);
  const [chatMessages, setChatMessages] = useState<Array<{ role: 'user' | 'assistant'; body: string }>>([]);
  const [chatQuestionSuggestions, setChatQuestionSuggestions] = useState<ChatQuestionSuggestion[]>([]);
  const [askedSuggestedQuestions, setAskedSuggestedQuestions] = useState<Set<string>>(() => new Set());
  const chatHistoryRef = useRef<HTMLDivElement>(null);
  const [questionSuggestionsLoading, setQuestionSuggestionsLoading] = useState(false);
  const [questionSuggestionsError, setQuestionSuggestionsError] = useState('');
  const askedQuestionKeys = new Set([
    ...askedSuggestedQuestions,
    ...chatMessages.filter((message) => message.role === 'user').map((message) => normalizeSuggestedQuestion(message.body)),
  ]);
  const hasAskedInChat = askedSuggestedQuestions.size > 0 || chatMessages.some((message) => message.role === 'user');
  const visibleChatQuestionSuggestions = hasAskedInChat ? [] : chatQuestionSuggestions.filter((suggestion) => !askedQuestionKeys.has(normalizeSuggestedQuestion(suggestion.question)));
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [chatBusy, setChatBusy] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [outputLanguage, setOutputLanguage] = useState('auto');
  const [defaultSummaryType, setDefaultSummaryType] = useState('detailed');
  const [outputLanguageReady, setOutputLanguageReady] = useState(false);
  const [summary, setSummary] = useState('');
  const [summaryBusy, setSummaryBusy] = useState(false);
  const [summaryPreparing, setSummaryPreparing] = useState(false);
  const [summaryError, setSummaryError] = useState('');
  const [cacheStale, setCacheStale] = useState(false);
  const [cacheHydratedKey, setCacheHydratedKey] = useState('');
  const [exporting, setExporting] = useState<ExportDestination | null>(null);
  const [exportNotice, setExportNotice] = useState<{ message: string; url?: string } | null>(null);
  const [guestLocked, setGuestLocked] = useState(false);
  const [importingGuest, setImportingGuest] = useState(false);
  const [apiPermissionRequired, setApiPermissionRequired] = useState(false);
  const transcriptLoadPromise = useRef<Promise<Segment[] | null> | null>(null);
  const transcriptLoadedVideoId = useRef<string | null>(null);
  const questionSuggestionsRequestKey = useRef('');
  const noteDraftRequestKey = useRef('');
  const noteSaveAttemptKey = useRef('');
  const pendingPanelAction = useRef<{
    url: string; action: PanelTab; timestamp: number | null; actionId?: string;
    noteMode?: 'ai' | 'manual' | null; instruction?: string; body?: string;
  } | null>(null);
  const skipNextNoteAutocapture = useRef(false);
  const autoDraftNote = useRef(false);
  const currentActiveTab = useRef(activeTab);
  const currentPageUrl = useRef(page?.url);
  currentActiveTab.current = activeTab;
  currentPageUrl.current = page?.url;
  const summaryPreparingRef = useRef(false);
  const autoSummaryKey = useRef('');
  const refreshedVideoCacheKey = useRef('');
  const savedContentRequests = useRef(new Map<string, Promise<{ summary: string | null; transcript: Segment[] } | null>>());
  const previousUserId = useRef<string | null>(session?.user.id ?? null);

  useEffect(() => {
    const currentUserId = session?.user.id ?? null;
    const previous = previousUserId.current;
    previousUserId.current = currentUserId;
    if (previous !== currentUserId && (previous || currentUserId)) {
      if (previous && !currentUserId) {
        void removeCachedUser(previous);
        void clearOutputLanguage(previous);
      }
      setTranscript([]); setTranscriptLoaded(false); transcriptLoadedVideoId.current = null;
      setSummary(''); setContentId(null); setNotes([]); setHighlights([]); setChatMessages([]); setConversationId(null);
      setCacheStale(false); setCacheHydratedKey('');
      refreshedVideoCacheKey.current = '';
    }
  }, [session?.user.id]);

  useEffect(() => {
    let cancelled = false;
    if (!session) {
      setOutputLanguage('auto');
      setDefaultSummaryType('detailed');
      setOutputLanguageReady(true);
      return () => { cancelled = true; };
    }
    setOutputLanguageReady(false);
    void getOutputLanguage(apiBase, session.user.id).then(({ language, summaryType }) => {
      if (!cancelled) setOutputLanguage(language);
      if (!cancelled) setDefaultSummaryType(summaryType);
    }).catch(() => {
      if (!cancelled) setOutputLanguage('auto');
    }).finally(() => {
      if (!cancelled) setOutputLanguageReady(true);
    });
    return () => { cancelled = true; };
  }, [session?.user.id, apiBase]);

  useEffect(() => {
    if (!session) return;
    const key = `noetix.outputLanguage.v1.${encodeURIComponent(session.user.id)}`;
    const onChanged = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      const value = changes[key]?.newValue as { language?: unknown; summaryType?: unknown } | undefined;
      if (area !== 'local' || !value) return;
      const changedLanguage = typeof value.language === 'string' && value.language !== outputLanguage;
      const changedSummaryType = typeof value.summaryType === 'string' && ['quick', 'detailed', 'transcript'].includes(value.summaryType) && value.summaryType !== defaultSummaryType;
      if (changedLanguage) setOutputLanguage(value.language as string);
      if (changedSummaryType) setDefaultSummaryType(value.summaryType as string);
      if (changedLanguage || changedSummaryType) { setSummary(''); autoSummaryKey.current = ''; }
    };
    const onRuntimeMsg = (msg: unknown) => {
      const payload = msg as { type?: string; preferences?: { language?: string; default_summary_type?: string } };
      if (payload?.type === 'NOETIX_PREFERENCES_CHANGED' && payload.preferences) {
        if (payload.preferences.language && payload.preferences.language !== outputLanguage) {
          setOutputLanguage(payload.preferences.language);
        }
        if (payload.preferences.default_summary_type && payload.preferences.default_summary_type !== defaultSummaryType) {
          setDefaultSummaryType(payload.preferences.default_summary_type);
        }
        setSummary('');
        autoSummaryKey.current = '';
      }
    };
    chrome.storage.onChanged.addListener(onChanged);
    chrome.runtime.onMessage.addListener(onRuntimeMsg);
    return () => {
      chrome.storage.onChanged.removeListener(onChanged);
      chrome.runtime.onMessage.removeListener(onRuntimeMsg);
    };
  }, [session?.user.id, outputLanguage, defaultSummaryType]);

  useEffect(() => {
    const history = chatHistoryRef.current;
    if (history) history.scrollTo({ top: history.scrollHeight, behavior: 'smooth' });
  }, [chatMessages, chatBusy]);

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
    const onTabActivated = (activeInfo: { tabId: number }) => readCurrentTab(activeInfo.tabId);
    const onTabUpdated = (tabId: number, changeInfo: { url?: string; title?: string }, tab: chrome.tabs.Tab) => {
      if (tabId === currentTabId && (changeInfo.url || changeInfo.title)) {
        const url = tab.url ?? tab.pendingUrl;
        if (url) setPage(classify(url, tab.title ?? ''));
      }
    };
    chrome.tabs.onActivated.addListener(onTabActivated);
    chrome.tabs.onUpdated.addListener(onTabUpdated);
    let lastActionId = '';
    const consumePendingSource = async (pendingSource: {
      url?: string; title?: string; autoProcess?: boolean; action?: PanelTab;
      timestamp?: number | null; actionId?: string; noteMode?: 'ai' | 'manual' | null;
      instruction?: string; body?: string;
    } | undefined) => {
      if (!pendingSource?.url) return;
      if (pendingSource.actionId && pendingSource.actionId === lastActionId) return;
      if (pendingSource.actionId) lastActionId = pendingSource.actionId;
      const url = pendingSource.url;
      const action = ['Summary', 'Transcript', 'Chat', 'Notes'].includes(pendingSource.action ?? '')
        ? pendingSource.action as PanelTab : undefined;
      const timestamp = typeof pendingSource.timestamp === 'number' && Number.isFinite(pendingSource.timestamp)
        ? Math.max(0, pendingSource.timestamp) : null;
      if (action) {
        pendingPanelAction.current = {
          url, action, timestamp, actionId: pendingSource.actionId,
          noteMode: pendingSource.noteMode, instruction: pendingSource.instruction, body: pendingSource.body,
        };
        setActiveTab(action);
        if (action === 'Notes' && timestamp !== null && (currentPageUrl.current !== url || currentActiveTab.current !== 'Notes')) {
          skipNextNoteAutocapture.current = true;
        }
        if (currentPageUrl.current === url) {
          if (action === 'Notes') {
            setNoteStartSeconds(timestamp);
            setNoteInstruction(pendingSource.instruction ?? '');
            setNoteDraft(pendingSource.noteMode === 'manual' ? pendingSource.body ?? '' : '');
            setNoteDraftSource(pendingSource.noteMode === 'ai' ? 'ai' : 'manual');
            setNoteEditorOpen(pendingSource.noteMode !== 'ai');
            setEditingNoteId(null);
            setAiNoteBusy(pendingSource.noteMode === 'ai');
            autoDraftNote.current = pendingSource.noteMode === 'ai';
            if (pendingSource.noteMode === 'ai') setNoteDraftTrigger((value) => value + 1);
          }
          pendingPanelAction.current = null;
        }
      }
      setPage(classify(url, pendingSource.title ?? ''));
      const current = await chrome.storage.session.get('pendingSource') as { pendingSource?: { actionId?: string } };
      if (!pendingSource.actionId || current.pendingSource?.actionId === pendingSource.actionId) {
        await chrome.storage.session.remove('pendingSource');
      }
      if (pendingSource.autoProcess) {
        const { apiBase: savedBase } = await chrome.storage.local.get({ apiBase }) as { apiBase: string };
        setApiBase(savedBase);
        void process(url, savedBase);
      }
    };
    void chrome.storage.session.get('pendingSource').then((stored: Record<string, unknown>) =>
      consumePendingSource(stored.pendingSource as Parameters<typeof consumePendingSource>[0]));
    const onStorageChanged = (changes: Record<string, chrome.storage.StorageChange>, areaName: string) => {
      if (areaName === 'session' && changes.pendingSource?.newValue) {
        void consumePendingSource(changes.pendingSource.newValue as Parameters<typeof consumePendingSource>[0]);
      }
    };
    const onRuntimeMessage = (message: { type?: string; pendingSource?: Parameters<typeof consumePendingSource>[0]; url?: string; title?: string }) => {
      if (message?.type === 'NOETIX_PAGE_ACTION') void consumePendingSource(message.pendingSource);
      if (message?.type === 'NOETIX_WEBPAGE_NAVIGATED' && message.url) setPage(classify(message.url, message.title ?? ''));
    };
    chrome.runtime.onMessage.addListener(onRuntimeMessage);
    chrome.storage.onChanged.addListener(onStorageChanged);
    void chrome.storage.local.get('pendingGuestResult').then((stored) => {
      const pending = stored.pendingGuestResult as PendingGuestResult | undefined;
      if (!pending) return;
      setPage(classify(pending.source_url, pending.title));
      setTranscript(pending.transcript);
      transcriptLoadedVideoId.current = youtubeVideoId(pending.source_url) ?? null;
      setTranscriptLoaded(true);
      setSummary(pending.summary ?? '');
      setStatus('Your free video is ready. Sign in when you want to save or export it.');
    });
    return () => {
      chrome.tabs.onActivated.removeListener(onTabActivated);
      chrome.tabs.onUpdated.removeListener(onTabUpdated);
      chrome.storage.onChanged.removeListener(onStorageChanged);
      chrome.runtime.onMessage.removeListener(onRuntimeMessage);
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
        transcriptLoadedVideoId.current = youtubeVideoId(pending.source_url) ?? null;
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
    const pageAction = pendingPanelAction.current?.url === page.url ? pendingPanelAction.current : null;
    setTranscript([]);
    transcriptLoadedVideoId.current = null;
    setTranscriptLoaded(false);
    setSummary('');
    setSummaryError('');
    setContentId(null);
    setNotes([]);
    setNoteStartSeconds(pageAction?.action === 'Notes' ? pageAction.timestamp : null);
    setNoteInstruction(pageAction?.action === 'Notes' ? pageAction.instruction ?? '' : '');
    setNoteDraft(pageAction?.action === 'Notes' && pageAction.noteMode === 'manual' ? pageAction.body ?? '' : '');
    setNoteDraftSource(pageAction?.action === 'Notes' && pageAction.noteMode === 'ai' ? 'ai' : 'manual');
    setNoteEditorOpen(!(pageAction?.action === 'Notes' && pageAction.noteMode === 'ai'));
    setEditingNoteId(null);
    autoDraftNote.current = pageAction?.action === 'Notes' && pageAction.noteMode === 'ai';
    setNoteTranscriptContext('');
    setNoteError('');
    setAiNoteBusy(pageAction?.action === 'Notes' && pageAction.noteMode === 'ai');
    setNoteSaveBusy(false);
    if (pageAction?.action === 'Notes' && pageAction.noteMode === 'ai') setNoteDraftTrigger((value) => value + 1);
    noteDraftRequestKey.current = '';
    setHighlights([]);
    setChatMessages([]);
    setChatQuestionSuggestions([]);
    setAskedSuggestedQuestions(new Set());
    setQuestionSuggestionsError('');
    setQuestionSuggestionsLoading(false);
    setConversationId(null);
    questionSuggestionsRequestKey.current = '';
    const videoId = youtubeVideoId(page.url);
    if (videoId) {
      const askedStorageKey = `noetixAskedChatQuestions.v2.${encodeURIComponent(session?.user.id ?? 'guest')}.${videoId}`;
      void chrome.storage.local.get(askedStorageKey).then((stored) => {
        if (currentPageUrl.current !== page.url) return;
        const asked = stored[askedStorageKey];
        if (Array.isArray(asked)) setAskedSuggestedQuestions((current) => new Set([...current, ...asked.filter((question): question is string => typeof question === 'string')]));
      }).catch(() => undefined);
    }
    if (pageAction) pendingPanelAction.current = null;
  }, [page?.url]);

  useEffect(() => {
    const videoId = youtubeVideoId(page?.url);
    const userId = session?.user.id;
    if (!videoId || !userId || !outputLanguageReady) {
      if (videoId && !userId) setCacheHydratedKey(`guest:${videoId}:${outputLanguage}`);
      return;
    }
    let cancelled = false;
    void readCachedVideo(userId, videoId).then((result) => {
      if (cancelled || currentPageUrl.current !== page?.url || session?.user.id !== userId) return;
      if (result) {
        const cached = result.snapshot;
        setCacheStale(result.stale);
        setContentId(cached.contentId);
        setPage((current) => current && current.url === page?.url && cached.title ? { ...current, title: cached.title } : current);
        if (cached.transcript.length) {
          setTranscript(cached.transcript);
          transcriptLoadedVideoId.current = videoId;
          setTranscriptLoaded(true);
        }
        setSummary(cached.summaries[summaryCacheKey(defaultSummaryType, outputLanguage)]?.text ?? '');
        setNotes(cached.notes);
        setHighlights(cached.highlights);
        const conversation = cached.conversations[0];
        setConversationId(conversation?.id ?? null);
        if (conversation) setChatMessages(cached.chatHistories[conversation.id] ?? []);
        setStatus(result.stale ? 'Showing saved video data while refreshing…' : 'Showing saved video data.');
        const refreshKey = `${userId}:${videoId}`;
        if (result.stale && refreshedVideoCacheKey.current !== refreshKey) {
          refreshedVideoCacheKey.current = refreshKey;
          void loadSavedContent(videoId, apiBase);
        }
      }
      setCacheHydratedKey(`${userId}:${videoId}:${outputLanguage}:${defaultSummaryType}`);
    }).catch(() => { if (!cancelled) setCacheHydratedKey(`${userId}:${videoId}:${outputLanguage}:${defaultSummaryType}`); });
    return () => { cancelled = true; };
  }, [page?.url, session?.user.id, outputLanguageReady, outputLanguage, defaultSummaryType, apiBase]);

  useEffect(() => {
    if (!page?.url || page.type !== 'youtube' || summary || (session && cacheHydratedKey !== `${session.user.id}:${youtubeVideoId(page.url)}:${outputLanguage}:${defaultSummaryType}`)) return;
    const key = `${apiBase}:${page.url}`;
    if (autoSummaryKey.current === key) return;
    autoSummaryKey.current = key;
    void openSummary(false);
  }, [page?.url, page?.type, apiBase, summary, session?.user.id, cacheHydratedKey, outputLanguage, defaultSummaryType]);

  useEffect(() => {
    if ((activeTab === 'Transcript' || activeTab === 'Chat' || activeTab === 'Notes') && page?.type === 'youtube' && !transcriptLoaded && !busy) {
      void loadTranscript(page.url, apiBase);
    }
  }, [activeTab, page?.url, page?.type, transcriptLoaded, busy, apiBase]);

  useEffect(() => {
    if (activeTab !== 'Notes' || page?.type !== 'youtube') return;
    if (skipNextNoteAutocapture.current) {
      skipNextNoteAutocapture.current = false;
      return;
    }
    void captureVideoMoment();
  }, [activeTab, page?.url, page?.type]);

  useEffect(() => {
    setNoteTranscriptContext(transcriptContextAt(noteStartSeconds, transcript));
  }, [noteStartSeconds, transcript]);

  useEffect(() => {
    if (activeTab !== 'Notes' || page?.type !== 'youtube') return;
    let cancelled = false;
    let reading = false;
    const refreshPlayerTime = async () => {
      if (reading) return;
      reading = true;
      try {
        const seconds = await readCurrentVideoTime();
        if (!cancelled && seconds !== null) setCurrentVideoSeconds(seconds);
      } finally { reading = false; }
    };
    void refreshPlayerTime();
    const timer = window.setInterval(() => void refreshPlayerTime(), 500);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [activeTab, page?.url, page?.type]);

  useEffect(() => {
    if (!autoDraftNote.current || activeTab !== 'Notes' || !page?.url || !contentId || !transcriptLoaded || noteStartSeconds === null) return;
    if (transcriptLoadedVideoId.current !== youtubeVideoId(page.url)) return;
    autoDraftNote.current = false;
    void draftAiNote(true);
  }, [activeTab, page?.url, contentId, transcriptLoaded, noteStartSeconds, noteDraftTrigger]);

  useEffect(() => {
    if (activeTab !== 'Notes' || !contentId || !noteEditorOpen || !noteDraft.trim() || noteDraftSource !== 'manual' || aiNoteBusy || noteSaveBusy) return;
    const pendingBody = noteDraft.trim();
    const attemptKey = `${editingNoteId ?? 'new'}:${pendingBody}`;
    if (noteSaveAttemptKey.current === attemptKey) return;
    const timer = window.setTimeout(() => {
      if (noteDraft.trim() === pendingBody) {
        noteSaveAttemptKey.current = attemptKey;
        void saveNote(pendingBody);
      }
    }, 900);
    return () => window.clearTimeout(timer);
  }, [activeTab, contentId, noteEditorOpen, noteDraft, noteDraftSource, aiNoteBusy, noteSaveBusy, editingNoteId]);

  useEffect(() => {
    if (page?.type !== 'youtube' || !transcriptLoaded || !transcript.length || (session && !outputLanguageReady)) return;
    const videoId = youtubeVideoId(page.url);
    if (!videoId || transcriptLoadedVideoId.current !== videoId) return;
    const requestKey = `${videoId}:${apiBase}:${outputLanguage}`;
    if (questionSuggestionsRequestKey.current === requestKey) return;
    questionSuggestionsRequestKey.current = requestKey;
    setChatQuestionSuggestions([]);
    void loadChatQuestionSuggestions(page.url, page.title, transcript, apiBase, requestKey, outputLanguage);
  }, [page?.url, page?.title, page?.type, apiBase, transcriptLoaded, transcript.length, outputLanguage, outputLanguageReady, session]);

  async function fetchSavedContent(videoId: string, base = apiBase): Promise<{ summary: string | null; transcript: Segment[] } | null> {
    const response = await authenticatedFetch(base, `/content/youtube/${videoId}`);
    if (!response.ok) return null;
    const saved = await response.json() as {
      id: string;
      title?: string;
      transcript?: { language?: string | null; segments?: Segment[] } | null;
      summary?: { type?: string; text: string; output_language?: string | null } | null;
      notes?: VideoNote[];
      highlights?: Array<{ id: string; selected_text: string; start_seconds: number | null }>;
      conversations?: Array<{ id: string }>;
    };
    setContentId(saved.id);
    if (saved.summary?.text) setSummary(saved.summary.text);
    const savedTranscript = saved.transcript?.segments ?? [];
    if (savedTranscript.length) {
      setTranscript(savedTranscript);
      transcriptLoadedVideoId.current = videoId;
      setTranscriptLoaded(true);
    }
    setNotes(saved.notes ?? []);
    setHighlights(saved.highlights ?? []);
    const conversation = saved.conversations?.[0];
    if (conversation) {
      setConversationId(conversation.id);
      const history = await authenticatedFetch(base, `/chat/conversations/${conversation.id}`);
      if (history.ok) {
        const data = await history.json() as { messages: Array<{ role: 'user' | 'assistant'; body: string }> };
        setChatMessages(data.messages);
        const video = await readCachedVideo(session!.user.id, videoId);
        const snapshot = video?.snapshot ?? emptyVideoSnapshot(videoId, saved.title ?? page?.title ?? 'YouTube video');
        await writeCachedVideo(session!.user.id, { ...snapshot, chatHistories: { ...snapshot.chatHistories, [conversation.id]: data.messages } });
      }
    }
    const userId = session?.user.id;
    if (userId) {
      const current = await readCachedVideo(userId, videoId);
      const snapshot = current?.snapshot ?? emptyVideoSnapshot(videoId, saved.title ?? page?.title ?? 'YouTube video');
      const summaries = { ...snapshot.summaries };
      if (saved.summary?.text) summaries[summaryCacheKey(saved.summary.type ?? 'detailed', saved.summary.output_language ?? 'auto')] = { text: saved.summary.text, savedAt: Date.now() };
      await writeCachedVideo(userId, {
        ...snapshot,
        contentId: saved.id,
        title: saved.title ?? page?.title ?? snapshot.title,
        transcript: saved.transcript?.segments ?? snapshot.transcript,
        transcriptLanguage: saved.transcript?.language ?? snapshot.transcriptLanguage,
        summaries,
        notes: saved.notes ?? [],
        highlights: saved.highlights ?? [],
        conversations: saved.conversations ?? [],
      });
      setCacheStale(false);
    }
    return { summary: saved.summary?.text ?? null, transcript: savedTranscript };
  }

  function loadSavedContent(videoId: string, base = apiBase): Promise<{ summary: string | null; transcript: Segment[] } | null> {
    const userId = session?.user.id;
    if (!userId) return Promise.resolve(null);
    const key = `${userId}:${videoId}`;
    const pending = savedContentRequests.current.get(key);
    if (pending) return pending;
    const request = fetchSavedContent(videoId, base).finally(() => {
      if (savedContentRequests.current.get(key) === request) savedContentRequests.current.delete(key);
    });
    savedContentRequests.current.set(key, request);
    return request;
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

  async function loadTranscript(url: string, base: string, backgroundRefresh = false): Promise<Segment[] | null> {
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
    const cached = session ? await readCachedVideo(session.user.id, videoId) : null;
    const hadCachedTranscript = Boolean(cached?.snapshot.transcript.length);
    if (!hadCachedTranscript && !backgroundRefresh) { setTranscript([]); transcriptLoadedVideoId.current = null; setSummary(''); }
    setSummaryError(''); setBusy(true); if (!hadCachedTranscript) setStatus('Loading transcript…');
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
            if (!hadCachedTranscript) setTranscript((previous) => [...previous, ...nextSegments]);
          }
          else if (event.type === 'result') {
            completed = true;
            transcriptLoadedVideoId.current = videoId;
            setTranscriptLoaded(true);
            setTranscript(loadedSegments);
            if (session) {
              const prior = await readCachedVideo(session.user.id, videoId);
              const snapshot = prior?.snapshot ?? emptyVideoSnapshot(videoId, event.data?.title ?? page?.title ?? 'YouTube video');
              await writeCachedVideo(session.user.id, { ...snapshot, title: event.data?.title ?? snapshot.title, transcript: loadedSegments, transcriptLanguage: event.data?.language ?? snapshot.transcriptLanguage });
              setCacheStale(false);
            }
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
    } catch (error) { if (hadCachedTranscript) setCacheStale(true); setStatus(hadCachedTranscript ? 'Could not refresh this video; showing the saved copy.' : error instanceof Error ? error.message : 'Could not load this transcript.'); setTranscriptLoaded(true); return null; }
    finally { setBusy(false); }
    })();
    transcriptLoadPromise.current = request;
    try { return await request; }
    finally { if (transcriptLoadPromise.current === request) transcriptLoadPromise.current = null; }
  }

  async function loadChatQuestionSuggestions(url: string, title: string, sourceTranscript: Segment[], base: string, requestKey: string, language: string) {
    const videoId = youtubeVideoId(url);
    if (!videoId) return;
    const accountKey = session?.user.id ?? 'guest';
    const storageKey = `noetixChatQuestionSuggestions.v6.${encodeURIComponent(accountKey)}.${videoId}.${language}`;
    const iconChoices: ChatQuestionSuggestion['icon'][] = ['idea', 'evidence', 'connection'];
    const validSuggestions = (value: unknown): value is ChatQuestionSuggestion[] => {
      if (!Array.isArray(value) || value.length !== 3) return false;
      const normalized = new Set<string>();
      return value.every((item) => {
        if (!item || typeof item.question !== 'string' || typeof item.context !== 'string' || !iconChoices.includes(item.icon)) return false;
        const key = normalizeSuggestedQuestion(item.question);
        if (!key || normalized.has(key) || !/[?؟？]$/.test(item.question) || item.question.split(/\s+/).length > 12 || item.context.split(/\s+/).length < 2 || item.context.split(/\s+/).length > 6) return false;
        normalized.add(key);
        return true;
      });
    };

    setQuestionSuggestionsLoading(true);
    setQuestionSuggestionsError('');
    try {
      const videoCache = session ? await readCachedVideo(session.user.id, videoId) : null;
      const cached = videoCache?.snapshot.suggestions[language] ?? (await chrome.storage.local.get(storageKey))[storageKey];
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
      if (session) {
        const current = await readCachedVideo(session.user.id, videoId);
        const snapshot = current?.snapshot ?? emptyVideoSnapshot(videoId, title);
        await writeCachedVideo(session.user.id, { ...snapshot, suggestions: { ...snapshot.suggestions, [language]: suggestions } });
      } else await chrome.storage.local.set({ [storageKey]: suggestions });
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
        body: JSON.stringify({ video_title: displayVideoTitle(page.title), source_url: page.url, summary_type: defaultSummaryType, force_regenerate: forceRegenerate, transcript: sourceTranscript.map(({ text, start_seconds }) => ({ text, start_seconds })) }),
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
      if (session && generatedSummary.trim()) {
        const videoId = youtubeVideoId(page.url);
        if (videoId) {
          const cached = await readCachedVideo(session.user.id, videoId);
          const snapshot = cached?.snapshot ?? emptyVideoSnapshot(videoId, page.title);
          const key = summaryCacheKey(defaultSummaryType, outputLanguage);
          await writeCachedVideo(session.user.id, { ...snapshot, summaries: { ...snapshot.summaries, [key]: { text: generatedSummary.trim(), savedAt: Date.now() } } });
        }
      }
    } catch (error) {
      setSummaryError(error instanceof Error ? error.message : 'Could not generate the summary.');
    } finally { setSummaryBusy(false); }
  }

  async function openSummary(activateTab = true) {
    if (activateTab) setActiveTab('Summary');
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
      let savedContent: { summary: string | null; transcript: Segment[] } | null = null;
      if (videoId && session) {
        savedContent = await loadSavedContent(videoId, apiBase);
        if (savedContent?.summary) {
          setSummary(savedContent.summary);
        }
      }
      const transcriptForSummary = transcriptLoadPromise.current
        ? await transcriptLoadPromise.current
        : savedContent?.transcript.length ? savedContent.transcript : transcript.length ? transcript : await loadTranscript(page.url, apiBase);
      if (!transcriptForSummary?.length) {
        if (!savedContent?.summary) setSummaryError('We couldn’t create a summary for this video. Captions may be unavailable, or the video service may be temporarily unreachable.');
        return;
      }
      if (!savedContent?.summary) await generateSummary(transcriptForSummary);
    } finally {
      summaryPreparingRef.current = false;
      setSummaryPreparing(false);
    }
  }

  async function readCurrentVideoTime(): Promise<number | null> {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (tab?.id === undefined) return null;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      try {
        const result = await chrome.tabs.sendMessage(tab.id, { type: 'NOETIX_GET_VIDEO_TIME' }) as { currentTime?: number | null } | undefined;
        if (typeof result?.currentTime === 'number' && Number.isFinite(result.currentTime)) return Math.max(0, result.currentTime);
      } catch { /* The YouTube content script may still be attaching to the page. */ }
      if (attempt < 3) await new Promise((resolve) => window.setTimeout(resolve, 250));
    }
    return null;
  }

  async function captureVideoMoment() {
    setNoteError('');
    try {
      const seconds = await readCurrentVideoTime();
      if (seconds === null) {
        setNoteError('Couldn’t read the YouTube player time. Keep the video open and try again.');
        return;
      }
      setCurrentVideoSeconds(seconds);
      setNoteStartSeconds(seconds);
    } catch (error) {
      setNoteError(error instanceof Error ? error.message : 'Couldn’t read the YouTube player time.');
    }
  }

  async function draftAiNote(queuedRequest = false) {
    if (!contentId || (aiNoteBusy && !queuedRequest)) return;
    let seconds = noteStartSeconds;
    if (seconds === null) seconds = await readCurrentVideoTime();
    if (seconds === null) {
      setNoteError('Capture a timestamp from the YouTube player before drafting an AI note.');
      return;
    }
    setNoteStartSeconds(seconds);
    const requestKey = `${page?.url ?? ''}:${contentId}:${Date.now()}`;
    noteDraftRequestKey.current = requestKey;
    setAiNoteBusy(true);
    setNoteError('');
    try {
      const response = await authenticatedFetch(apiBase, `/content/${contentId}/notes/draft`, {
        method: 'POST',
        body: JSON.stringify({ start_seconds: seconds, instruction: noteInstruction.trim() }),
      });
      const result = await response.json().catch(() => null) as { body?: string; source_text?: string; detail?: string } | null;
      if (!response.ok || !result?.body) throw new Error(result?.detail ?? `Could not draft this note (${response.status}).`);
      if (noteDraftRequestKey.current !== requestKey) return;
      setNoteDraft(result.body);
      setNoteDraftSource('ai');
      setNoteEditorOpen(false);
      const sourceText = result.source_text ?? transcriptContextAt(seconds, transcript);
      setNoteTranscriptContext(sourceText);
      await saveNote(result.body, sourceText);
    } catch (error) {
      if (noteDraftRequestKey.current === requestKey) {
        setNoteEditorOpen(true);
        setNoteError(error instanceof Error ? error.message : 'Could not draft this note.');
      }
    } finally { if (noteDraftRequestKey.current === requestKey) setAiNoteBusy(false); }
  }

  async function saveNote(bodyOverride?: string, sourceTextOverride?: string) {
    const body = (bodyOverride ?? noteDraft).trim();
    if (!contentId || !body || noteSaveBusy) {
      if (!contentId) setNoteError('Sign in to save notes with this video.');
      return;
    }
    setNoteSaveBusy(true);
    try {
      setNoteError('');
      const isUpdate = editingNoteId !== null;
      const response = await authenticatedFetch(apiBase, isUpdate ? `/content/notes/${editingNoteId}` : `/content/${contentId}/notes`, {
        method: isUpdate ? 'PATCH' : 'POST',
        body: JSON.stringify(isUpdate ? { body } : {
          body,
          start_seconds: noteStartSeconds,
          source_text: (sourceTextOverride ?? noteTranscriptContext) || null,
          instruction: noteInstruction.trim() || null,
        }),
      });
      if (!response.ok) throw new Error((await response.json().catch(() => null) as ApiError | null)?.detail ?? `Could not save note (${response.status}).`);
      const saved = await response.json() as VideoNote;
      setNotes((current) => isUpdate ? current.map((note) => note.id === saved.id ? saved : note) : [...current, saved]);
      if (session && page?.url) {
        const videoId = youtubeVideoId(page.url);
        if (videoId) {
          const cached = await readCachedVideo(session.user.id, videoId);
          const snapshot = cached?.snapshot ?? emptyVideoSnapshot(videoId, page.title);
          const nextNotes = isUpdate ? snapshot.notes.map((note) => note.id === saved.id ? saved : note) : [...snapshot.notes, saved];
          await writeCachedVideo(session.user.id, { ...snapshot, notes: nextNotes });
        }
      }
      const hasNewerEdits = noteDraftRef.current.trim() && noteDraftRef.current.trim() !== body;
      noteSaveAttemptKey.current = '';
      if (hasNewerEdits) {
        setEditingNoteId(saved.id);
        setNoteEditorOpen(true);
      } else {
        setNoteDraft('');
        setNoteDraftSource('manual');
        setNoteInstruction('');
        setNoteStartSeconds(null);
        setNoteTranscriptContext('');
        setEditingNoteId(null);
        setNoteEditorOpen(false);
      }
    } catch (error) { setNoteError(error instanceof Error ? error.message : 'Could not save note.'); }
    finally { setNoteSaveBusy(false); }
  }

  function beginNewNote() {
    setEditingNoteId(null);
    setNoteDraft('');
    setNoteDraftSource('manual');
    setNoteInstruction('');
    setNoteStartSeconds(null);
    setNoteTranscriptContext('');
    setNoteError('');
    setNoteEditorOpen(true);
    void captureVideoMoment();
  }

  function editSavedNote(note: VideoNote) {
    setEditingNoteId(note.id);
    setNoteDraft(note.body);
    setNoteDraftSource('manual');
    setNoteInstruction(note.instruction ?? '');
    setNoteStartSeconds(note.start_seconds);
    setNoteTranscriptContext(note.source_text ?? '');
    setNoteError('');
    setNoteEditorOpen(true);
  }

  async function highlightNote(note: VideoNote) {
    if (note.start_seconds === null || !transcript.length) return;
    const nearest = transcript.reduce((best, segment) =>
      Math.abs(segment.start_seconds - note.start_seconds!) < Math.abs(best.start_seconds - note.start_seconds!) ? segment : best, transcript[0]!);
    await saveHighlight(nearest);
  }

  async function seekVideoToTimestamp(seconds: number) {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (tab?.id === undefined) throw new Error('Open this video in YouTube to jump to that moment.');
    const result = await chrome.tabs.sendMessage(tab.id, { type: 'NOETIX_SEEK_VIDEO', seconds }) as { ok?: boolean } | undefined;
    if (!result?.ok) throw new Error('Couldn’t seek the YouTube player to that moment.');
  }

  async function jumpToTimestamp(seconds: number) {
    try {
      await seekVideoToTimestamp(seconds);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Couldn’t jump to that moment.');
    }
  }

  async function jumpToNote(note: VideoNote) {
    if (note.start_seconds === null) return;
    try { await seekVideoToTimestamp(note.start_seconds); }
    catch (error) { setNoteError(error instanceof Error ? error.message : 'Couldn’t jump to this note.'); }
  }

  async function deleteNote(noteId: string) {
    try {
      const response = await authenticatedFetch(apiBase, `/content/notes/${noteId}`, { method: 'DELETE' });
      if (!response.ok) throw new Error(`Could not delete note (${response.status}).`);
      setNotes((current) => current.filter((note) => note.id !== noteId));
      const videoId = youtubeVideoId(page?.url);
      if (session && videoId) {
        const cached = await readCachedVideo(session.user.id, videoId);
        if (cached) await writeCachedVideo(session.user.id, { ...cached.snapshot, notes: cached.snapshot.notes.filter((note) => note.id !== noteId) });
      }
    } catch (error) { setNoteError(error instanceof Error ? error.message : 'Could not delete note.'); }
  }

  function exportNoteFile(scope: 'current' | 'all', selectedNote?: VideoNote) {
    if (!page) return;
    const unsavedDraft: VideoNote | null = noteDraft.trim() ? {
      id: 'draft', body: noteDraft.trim(), start_seconds: noteStartSeconds,
      source_text: noteTranscriptContext || null, instruction: noteInstruction || null,
    } : null;
    const selectedNotes = scope === 'all'
      ? [...notes, ...(unsavedDraft ? [unsavedDraft] : [])]
      : selectedNote ? [selectedNote] : unsavedDraft ? [unsavedDraft] : [];
    if (!selectedNotes.length) return;

    const noteMarkdown = selectedNotes.map((note, index) => {
      const at = note.start_seconds === null ? 'No timestamp' : timestamp(note.start_seconds);
      const watchUrl = note.start_seconds === null ? page.url : `${page.url}${page.url.includes('?') ? '&' : '?'}t=${Math.floor(note.start_seconds)}s`;
      const source = note.source_text ? `\n\n> ${note.source_text.replace(/\r?\n/g, ' ')}` : '';
      return `## ${at}${selectedNotes.length > 1 ? ` · Note ${index + 1}` : ''}\n\n${note.body}${source}\n\n[Open this moment on YouTube](${watchUrl})`;
    }).join('\n\n---\n\n');
    const title = displayVideoTitle(page.title).replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim() || 'YouTube video';
    const markdown = `# ${title} · ${scope === 'all' ? 'Notes' : 'Note'}\n\n> [Watch on YouTube](${page.url})\n\n${noteMarkdown}\n`;
    const blobUrl = URL.createObjectURL(new Blob([markdown], { type: 'text/markdown;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = blobUrl;
    link.download = `${title}${scope === 'all' ? ' - notes' : ' - note'}.md`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1_000);
    setExportNotice({ message: scope === 'all' ? 'All video notes exported as Markdown.' : 'Note exported as Markdown.' });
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
      const videoId = youtubeVideoId(page?.url);
      if (session && videoId) {
        const cached = await readCachedVideo(session.user.id, videoId);
        const snapshot = cached?.snapshot ?? emptyVideoSnapshot(videoId, page?.title ?? 'YouTube video');
        await writeCachedVideo(session.user.id, { ...snapshot, highlights: [...snapshot.highlights, { id: saved.id, selected_text: segment.text, start_seconds: segment.start_seconds }] });
      }
      setStatus('Highlight saved.');
    } catch (error) { setStatus(error instanceof Error ? error.message : 'Could not save highlight.'); }
  }

  async function deleteHighlight(highlightId: string) {
    try {
      const response = await authenticatedFetch(apiBase, `/content/highlights/${highlightId}`, { method: 'DELETE' });
      if (!response.ok) throw new Error(`Could not delete highlight (${response.status}).`);
      setHighlights((current) => current.filter((row) => row.id !== highlightId));
      const videoId = youtubeVideoId(page?.url);
      if (session && videoId) {
        const cached = await readCachedVideo(session.user.id, videoId);
        if (cached) await writeCachedVideo(session.user.id, { ...cached.snapshot, highlights: cached.snapshot.highlights.filter((row) => row.id !== highlightId) });
      }
    } catch (error) { setStatus(error instanceof Error ? error.message : 'Could not delete highlight.'); }
  }

  async function sendChatMessage(body = chatPrompt) {
    const text = body.trim();
    if (!contentId || !text || chatBusy) return;
    const normalizedText = normalizeSuggestedQuestion(text);
    if (chatQuestionSuggestions.some((suggestion) => normalizeSuggestedQuestion(suggestion.question) === normalizedText)) {
      setAskedSuggestedQuestions((current) => new Set(current).add(normalizedText));
      const videoId = youtubeVideoId(page?.url);
      if (videoId) {
        const askedStorageKey = `noetixAskedChatQuestions.v2.${encodeURIComponent(session?.user.id ?? 'guest')}.${videoId}`;
        void chrome.storage.local.get(askedStorageKey).then((stored) => {
          const prior = Array.isArray(stored[askedStorageKey]) ? stored[askedStorageKey].filter((question: unknown): question is string => typeof question === 'string') : [];
          return chrome.storage.local.set({ [askedStorageKey]: [...new Set([...prior, normalizedText])] });
        }).catch(() => undefined);
      }
    }
    setChatBusy(true);
    setChatPrompt('');
    setChatMessages((current) => [...current, { role: 'user', body: text }]);
    try {
      const response = await authenticatedFetch(apiBase, `/chat/${contentId}/messages`, {
        method: 'POST', body: JSON.stringify({ conversation_id: conversationId, body: text }),
      });
      if (!response.ok) throw new Error((await response.json().catch(() => null) as ApiError | null)?.detail ?? `Chat request failed (${response.status}).`);
      if (!response.body) throw new Error('The chat stream is unavailable.');
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let streamError = '';
      let streamedAnswer = '';
      let resolvedConversationId = conversationId;
      const handleFrame = (frame: string) => {
        const line = frame.split('\n').find((part) => part.startsWith('data: '));
        if (!line) return;
        const event = JSON.parse(line.slice(6)) as { type: string; text?: string; message?: string; conversation_id?: string };
        const delta = event.text;
        if (event.type === 'delta' && delta) {
          streamedAnswer += delta;
          setChatMessages((current) => {
            const last = current[current.length - 1];
            if (last?.role === 'assistant') return [...current.slice(0, -1), { ...last, body: last.body + delta }];
            return [...current, { role: 'assistant', body: delta }];
          });
        } else if (event.type === 'done' && event.conversation_id) {
          resolvedConversationId = event.conversation_id;
          setConversationId(resolvedConversationId);
        } else if (event.type === 'error') {
          streamError = event.message ?? 'The assistant could not finish this reply.';
        }
      };
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const frames = buffer.split('\n\n');
        buffer = frames.pop() ?? '';
        for (const frame of frames) handleFrame(frame);
        if (streamError) throw new Error(streamError);
      }
      buffer += decoder.decode();
      if (buffer.trim()) handleFrame(buffer);
      if (streamError) throw new Error(streamError);
      setChatMessages((current) => current[current.length - 1]?.role === 'assistant'
        ? current
        : [...current, { role: 'assistant', body: 'I couldn’t get a reply just now. Please try again.' }]);
      if (session) {
        const videoId = youtubeVideoId(page?.url);
        if (videoId) {
          const cached = await readCachedVideo(session.user.id, videoId);
          const snapshot = cached?.snapshot ?? emptyVideoSnapshot(videoId, page?.title ?? 'YouTube video');
          const nextConversationId = resolvedConversationId;
          if (nextConversationId) {
            const nextHistory = [...(snapshot.chatHistories[nextConversationId] ?? []), { role: 'user' as const, body: text }, { role: 'assistant' as const, body: streamedAnswer }];
            await writeCachedVideo(session.user.id, { ...snapshot, chatHistories: { ...snapshot.chatHistories, [nextConversationId]: nextHistory } });
          }
        }
      }
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'Could not send your message.';
      setStatus(detail);
      setChatMessages((current) => current[current.length - 1]?.role === 'assistant'
        ? current
        : [...current, { role: 'assistant', body: 'I couldn’t get a reply just now. Please try again.' }]);
    }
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
  const showStatusCard = cacheStale || apiPermissionRequired || status.startsWith('API:') || (activeTab === 'Transcript' && !busy && /failed|could not|unavailable|used|denied|error/i.test(status));
  if (page?.type === 'webpage') return <WebPagePanel key={page.url} page={page} session={session} apiBase={apiBase} outputLanguage={outputLanguage} summaryType={defaultSummaryType}/>;
  if (page?.type === 'unsupported') return <main className="shell webpage-shell"><header className="topbar"><strong>Noetix</strong></header><section className="webpage-heading"><span className="webpage-domain">PAGE ACCESS UNAVAILABLE</span><h1>This page can’t be opened in Noetix</h1><p>Noetix works on readable public webpages and YouTube. Browser settings pages, extension stores, and protected pages are restricted by Chrome.</p></section></main>;
  return <main className="shell">
    <header className="topbar"><div className="brand-line"><span className="brand-wordmark"><img src={brandWordmark} alt="Noetix"/></span><span className="topbar-context">{activeTab}</span></div><div className="topbar-tools"><button className="icon-button" title="API settings" onClick={() => setStatus(`API: ${apiBase}`)}><Settings2 size={17}/></button><button className="profile-button" title={session ? `Account: ${session.user.email || 'Noetix'}` : 'Sign in to save and export'} onClick={() => { if (session) { setSettingsOpen(true); return; } const loginUrl = new URL('/login', `${noetixWebBase}/`); loginUrl.searchParams.set('handoff', '1'); void chrome.tabs.create({ url: loginUrl.toString() }); }}>{session ? (session.user.email?.[0]?.toUpperCase() || 'N') : <LockKeyhole size={16}/>}</button></div></header>
    <nav className="tabs" aria-label="Video sections">{(['Summary', 'Transcript', 'Notes', 'Chat'] as PanelTab[]).map((tab) => { const Icon = tab === 'Summary' ? FileText : tab === 'Transcript' ? ListVideo : tab === 'Notes' ? StickyNote : MessageCircle; return <button key={tab} className={activeTab === tab ? 'tab active' : 'tab'} onClick={() => { setIsScrolled(false); tab === 'Summary' ? void openSummary() : setActiveTab(tab); }}><Icon size={14}/>{tab}</button>; })}</nav>
    {activeTab === 'Summary' ? <section className={`video-card ${isScrolled ? 'is-collapsed' : ''}`}><div className="video-thumb"><img src={currentVideoThumbnail} alt={page ? `Thumbnail for ${displayVideoTitle(page.title)}` : 'YouTube video thumbnail'} onError={() => { if (currentVideoId) setThumbnailFallbacks((current) => { const failedCount = current[currentVideoId] ?? 0; return failedCount < 2 ? { ...current, [currentVideoId]: failedCount + 1 } : current; }); }}/><span className="video-source"><Play size={10} fill="currentColor"/> YouTube</span></div><div className="video-info"><h1>{page ? displayVideoTitle(page.title) : 'Open a YouTube video'}</h1><div className="video-meta"><span>{page ? (page.url.match(/^https?:\/\/([^/]+)/)?.[1]?.replace(/^www\./, '') ?? 'YouTube video') : 'YouTube video'}</span><span>•</span><span>{busy ? 'Processing video…' : page ? 'Ready to explore' : 'Open a video to get started'}</span></div></div></section> : activeTab === 'Chat' ? <section className="chat-video-context"><img src={currentVideoThumbnail} alt=""/><div><span>ABOUT THIS VIDEO</span><strong title={page ? displayVideoTitle(page.title) : 'Open a YouTube video'}>{page ? displayVideoTitle(page.title) : 'Open a YouTube video'}</strong></div><small>{transcript.length ? `${transcript.length} sections` : busy ? 'Getting ready' : 'YouTube'}</small></section> : <div className="video-context"><span className="sync-dot"/>{page ? displayVideoTitle(page.title) : 'Open a YouTube video'}<span className="context-status">{busy ? 'Processing…' : transcript.length ? `${transcript.length} transcript sections` : 'YouTube'}</span></div>}
    {exportNotice && <div className="export-notice" role="status">{exportNotice.message}{exportNotice.url && <a href={exportNotice.url} target="_blank" rel="noreferrer">Open page</a>}</div>}
    {activeTab === 'Transcript' && <>
      <div className="transcript-tools"><label className="search-box"><Search size={15}/><input aria-label="Search transcript" placeholder="Search transcript" value={searchTerm} onChange={(event) => setSearchTerm(event.target.value)}/>{searchTerm && <button onClick={() => setSearchTerm('')}>×</button>}</label><ExportMenu contentType="transcript" disabled={!transcript.length} exporting={exporting} onExport={exportContent}/></div>
      <div className="chapter-row"><button onClick={() => setChapter(chapter === 'All chapters' ? 'Chapter 1' : 'All chapters')}>{chapter}<ChevronDown size={14}/></button><button className="tool-button" onClick={() => {setTranscript([]);setTranscriptLoaded(false);}} title="Reload transcript"><RotateCw size={14}/></button></div>
    </>}
    {showStatusCard && <section className="status-card"><span className="status-dot" />{apiPermissionRequired ? 'Allow Noetix to connect to the video service.' : status}{apiPermissionRequired && <button className="permission-action" onClick={() => void ensureOriginPermission(apiBase).then(() => { if (page) { setApiPermissionRequired(false); setTranscriptLoaded(false); void openSummary(); } }).catch((cause) => setStatus(cause instanceof Error ? cause.message : 'API access was not granted.'))}>Allow access</button>}</section>}
    <section
      className={`content-view ${activeTab.toLowerCase()}`}
      onScroll={(event) => {
        const top = event.currentTarget.scrollTop;
        if (top > 25 && !isScrolled) {
          setIsScrolled(true);
        } else if (top <= 8 && isScrolled) {
          setIsScrolled(false);
        }
      }}
    >
      {activeTab === 'Transcript' ? shownTranscript.length ? shownTranscript.map((segment, index) => <article className="segment" key={`${segment.start_seconds}-${index}`}><time><Play size={10} fill="currentColor"/>{new Date(segment.start_seconds * 1000).toISOString().slice(14, 19)}</time><p>{segment.text}</p><button className="segment-highlight" title="Save this passage as a highlight" onClick={() => void saveHighlight(segment)}><Sparkles size={12}/>Highlight</button></article>) : <div className="empty"><BookOpen size={24}/><h2>{transcriptLoaded ? 'Transcript unavailable' : 'Transcript will appear here'}</h2><p>{transcriptLoaded ? 'This video doesn’t have an accessible transcript yet.' : 'Your video is being prepared.'}</p></div>
       : activeTab === 'Summary' ? <div className="summary-live">
          <div className="summary-heading"><div><div className="eyebrow">VIDEO INSIGHTS</div><h2>Summary</h2></div></div>
          <p className="summary-intro">{defaultSummaryType === 'quick' ? 'A concise executive overview with the most useful takeaways.' : defaultSummaryType === 'transcript' ? 'A timestamp-by-timestamp walkthrough of the video.' : 'A detailed, transcript-grounded guide to the full video.'}</p>
          {summaryPreparing && !transcript.length ? <div className="summary-placeholder is-loading"><span className="button-spinner"/><strong>Preparing your video summary…</strong><span>We’re gathering the key ideas and organizing them for you.</span></div> : !transcript.length ? <div className="empty summary-empty"><BookOpen size={23}/><h2>Summary unavailable</h2><p>{summaryError || (guestLocked ? 'Sign in to summarize another video.' : page?.type === 'youtube' ? 'We couldn’t create a summary for this video. Try again in a moment.' : 'Open a YouTube video to create a summary.')}</p></div> : <>
            <div className="summary-actions"><div className="summary-action-buttons">{summary && <ExportMenu contentType="summary" disabled={summaryBusy || summaryPreparing} exporting={exporting} onExport={exportContent}/>}<button className="primary-action" onClick={() => void generateSummary(transcript, Boolean(summary))} disabled={summaryBusy || summaryPreparing}>{summaryBusy || summaryPreparing ? <><span className="button-spinner"/>{summaryPreparing ? 'Preparing…' : 'Generating…'}</> : summary ? <><RefreshCw size={13}/>Regenerate</> : <><WandSparkles size={14}/>Generate {defaultSummaryType === 'quick' ? 'concise' : defaultSummaryType === 'transcript' ? 'transcript breakdown' : 'detailed'} summary</>}</button></div></div>
            {summaryError && <div className="summary-error" role="alert"><strong>Couldn’t generate summary</strong><span>{summaryError}</span><small>Check LLM_PROVIDER and the matching API key in apps/backend/.env, then restart the API.</small></div>}
            {summary ? <SummaryMarkdown text={summary} onTimestamp={(seconds) => void jumpToTimestamp(seconds)} onRegenerate={() => void generateSummary(transcript, true)}/> : !summaryBusy && !summaryError ? <div className="summary-placeholder"><Sparkles size={20}/><strong>Your video summary will appear here</strong><span>The configured provider streams the result as it writes. You can switch providers in the backend configuration.</span></div> : null}
            {summaryBusy && !summary && <div className="summary-placeholder is-loading"><span className="button-spinner"/><strong>Writing your summary…</strong><span>Turning the video’s key ideas into clear notes.</span></div>}
            {summaryBusy && summary && <div className="stream-indicator"><span className="pulse"/>Writing summary…</div>}
            {!!summary && (questionSuggestionsLoading || !!visibleChatQuestionSuggestions.length || !!questionSuggestionsError) && <section className="summary-questions"><div><span>BASED ON THIS VIDEO</span><h3>Questions to explore</h3></div>{visibleChatQuestionSuggestions.length ? <ChatQuestionCards suggestions={visibleChatQuestionSuggestions} disabled={!contentId || chatBusy} className="summary-question-list" onSelect={(question) => { setActiveTab('Chat'); void sendChatMessage(question); }}/>: questionSuggestionsLoading || questionSuggestionsError ? <p className="question-suggestions-status">{questionSuggestionsLoading ? 'Finding questions from the video…' : questionSuggestionsError}</p> : null}</section>}
          </>}
       </div>
       : activeTab === 'Notes' ? <div className="notes-workspace">
          {aiNoteBusy ? <section className="note-processing-card" role="status" aria-live="polite"><span className="note-processing-spinner"><span className="button-spinner"/></span><div><span className="note-kicker">AI NOTE</span><h2>Creating your note…</h2><p>Using the transcript around {noteStartSeconds === null ? 'this moment' : timestamp(noteStartSeconds)}. Your note will appear here when it’s ready.</p></div></section>
           : noteDraft.trim() && !noteEditorOpen ? <article className="note-draft-card"><div className="note-draft-heading"><span className="note-item-time"><Play size={10} fill="currentColor"/>{noteStartSeconds === null ? 'Untimed draft' : timestamp(noteStartSeconds)}</span><span className="note-draft-label">{noteError ? 'Not saved' : noteDraftSource === 'ai' ? 'AI draft' : 'Note draft'}</span></div><p className="note-draft-body" dir={containsArabic(noteDraft) ? 'rtl' : 'ltr'} lang={containsArabic(noteDraft) ? 'ar' : undefined}>{noteDraft}</p>{noteError && <p className="note-error" role="alert">{noteError}</p>}<div className="note-draft-actions"><button type="button" className="note-secondary-action" onClick={() => setNoteEditorOpen(true)}>Edit</button><button type="button" className="note-secondary-action" onClick={() => exportNoteFile('current')}><Download size={13}/>Export note</button>{noteError ? <button type="button" className="note-secondary-action" onClick={() => void saveNote()} disabled={!contentId || noteSaveBusy}>{noteSaveBusy ? 'Saving…' : 'Retry save'}</button> : <span className="note-saved-state"><Check size={13}/>Saved automatically</span>}</div></article>
           : noteEditorOpen ? <section className="note-composer note-composer-compact">
              <div className="note-composer-heading"><div><span className="note-kicker">CAPTURE A MOMENT</span><h2>New note</h2></div><div className="note-time-control"><span><Play size={11} fill="currentColor"/>{currentVideoSeconds === null ? 'No time set' : timestamp(currentVideoSeconds)}</span><button type="button" onClick={() => void captureVideoMoment()} title="Use the current YouTube time for this note"><RotateCw size={13}/>Mark</button></div></div>
              <details className="note-instruction-disclosure"><summary><span><WandSparkles size={12}/>AI instruction</span><span>Optional<ChevronDown size={12}/></span></summary><textarea value={noteInstruction} onChange={(event) => setNoteInstruction(event.target.value)} placeholder="What should the note focus on?" rows={2}/></details>
              <div className="note-ai-row"><span>Draft from the nearby transcript</span><button type="button" className="note-ai-button" onClick={() => void draftAiNote()} disabled={!contentId || noteStartSeconds === null || aiNoteBusy}>{aiNoteBusy ? <><span className="button-spinner"/>Drafting…</> : <><WandSparkles size={14}/>Draft with AI</>}</button></div>
              <label className="note-body-field"><span>Your note</span><textarea className="note-input" dir="auto" placeholder="Write your own note, or draft one with AI…" value={noteDraft} onChange={(event) => { setNoteDraft(event.target.value); setNoteDraftSource('manual'); setNoteError(''); }} rows={3}/></label>
              {noteError && <p className="note-error" role="alert">{noteError}</p>}
              <div className="note-save-row"><span>{!contentId ? 'Sign in to save notes with this video.' : noteSaveBusy ? 'Saving note…' : noteError ? noteError : noteDraft.trim() ? 'Saves automatically when you pause.' : 'Your note will save automatically as you write.'}</span>{noteError && noteDraft.trim() && <button type="button" className="note-secondary-action" onClick={() => { noteSaveAttemptKey.current = ''; void saveNote(); }} disabled={!contentId || noteSaveBusy}>Retry</button>}</div>
            </section> : null}
          <section className="notes-list"><div className="notes-list-heading"><h2>Notes</h2><span>{notes.length}</span><div className="notes-list-actions"><button className="notes-export-button" type="button" onClick={() => exportNoteFile('all')} disabled={!notes.length && !noteDraft.trim()}><Download size={13}/>Export all</button>{!noteEditorOpen && <button className="notes-export-button" type="button" onClick={beginNewNote}><StickyNote size={13}/>New note</button>}</div></div>
            {notes.length ? [...notes].reverse().map((note) => <article className="note-card" key={note.id}><div className="note-card-heading"><button className="note-item-time" onClick={() => void jumpToNote(note)} disabled={note.start_seconds === null} title={note.start_seconds === null ? 'No timestamp saved' : `Jump to ${timestamp(note.start_seconds)}`}><Play size={10} fill="currentColor"/>{note.start_seconds === null ? 'Untimed' : timestamp(note.start_seconds)}</button><span className="note-saved-pill"><Check size={11}/>Saved</span></div><p className="note-card-body" dir={containsArabic(note.body) ? 'rtl' : 'ltr'} lang={containsArabic(note.body) ? 'ar' : undefined}>{note.body}</p><div className="note-card-actions"><button type="button" className="note-card-action" onClick={() => void highlightNote(note)} disabled={note.start_seconds === null || !transcript.length}><Sparkles size={12}/>Highlight</button><button type="button" className="note-card-action" onClick={() => editSavedNote(note)}>Edit</button><button type="button" className="note-card-action" onClick={() => exportNoteFile('current', note)}><Download size={13}/>Export note</button><button type="button" className="note-card-delete" aria-label="Delete note" onClick={() => void deleteNote(note.id)}><Trash2 size={13}/></button></div></article>) : !noteDraft.trim() && !aiNoteBusy && !noteEditorOpen ? <div className="notes-empty"><StickyNote size={19}/><strong>No saved notes yet</strong><span>Your completed notes will appear here.</span><button type="button" className="note-secondary-action" onClick={beginNewNote}>Create a note</button></div> : null}
          </section>
        </div>
       : <div className="chat-stage">
          {!chatMessages.length && <div className="chat-welcome"><div className="chat-welcome-icon"><MessageCircle size={22}/><Sparkles size={12}/></div><span className="chat-kicker">YOUR VIDEO COMPANION</span><h2>What would you like to explore?</h2><p>Ask about an idea, example, or moment from this video.</p>{visibleChatQuestionSuggestions.length ? <ChatQuestionCards suggestions={visibleChatQuestionSuggestions} disabled={!contentId || chatBusy} onSelect={(question) => void sendChatMessage(question)}/> : <div className="chat-suggestions-empty">{questionSuggestionsLoading ? <span className="button-spinner"/> : <Sparkles size={14}/>}<span>{questionSuggestionsLoading ? 'Finding specific questions from the video…' : questionSuggestionsError || (askedSuggestedQuestions.size ? 'You’ve explored all the suggested questions.' : 'No question suggestions are available right now.')}</span></div>}</div>}
          {!!chatMessages.length && <div className="chat-history chat-history-scroll" ref={chatHistoryRef}>{chatMessages.map((message, index) => <ChatMessageRow key={`${message.role}-${index}`} message={message} session={session} onTimestamp={(seconds) => void jumpToTimestamp(seconds)}/>)}{chatBusy && chatMessages[chatMessages.length - 1]?.role !== 'assistant' && <ChatThinkingRow />}{!!visibleChatQuestionSuggestions.length && <section className="chat-followups"><span>QUESTIONS FROM THIS VIDEO</span><ChatQuestionCards suggestions={visibleChatQuestionSuggestions} disabled={!contentId || chatBusy} className="chat-followup-cards" onSelect={(question) => void sendChatMessage(question)}/></section>}</div>}
          <form className="chat-input" onSubmit={(event) => { event.preventDefault(); void sendChatMessage(); }}><span className="chat-input-icon"><Sparkles size={15}/></span><input aria-label="Ask about this video" dir="auto" placeholder="Ask a question about the video…" value={chatPrompt} onChange={(event)=>setChatPrompt(event.target.value)} disabled={!contentId || chatBusy}/><button aria-label="Send message" disabled={!contentId || !chatPrompt.trim() || chatBusy}><Send size={14}/></button></form><p className="chat-helper">Answers are grounded in this video’s transcript.</p>
        </div>}
    </section>
    <footer className="noetix-footer">
      <div className="noetix-footer-brand">
        <img src={brandMark} alt="" className="noetix-footer-logo" />
        <span className="noetix-footer-name">Noetix</span>
      </div>
      <div className="noetix-footer-rights">
        <span>© 2026 Noetix</span>
        <span className="noetix-footer-dot">•</span>
        <span>All rights reserved</span>
      </div>
    </footer>
    {settingsOpen && session && <AccountSettings apiBase={apiBase} userId={session.user.id} initialOutputLanguage={outputLanguage} onClose={() => setSettingsOpen(false)} onOutputLanguageChange={(language) => {
      setOutputLanguage(language);
      void saveOutputLanguage(session.user.id, language);
      setChatQuestionSuggestions([]);
      setSummary('');
      setSummaryError('');
      autoSummaryKey.current = '';
      void (async () => {
        const videoId = youtubeVideoId(page?.url);
        const cached = videoId ? await readCachedVideo(session.user.id, videoId) : null;
        const savedSummary = cached?.snapshot.summaries[summaryCacheKey(defaultSummaryType, language)]?.text;
        if (savedSummary) {
          setSummary(savedSummary);
          if (videoId && cached?.stale) void loadSavedContent(videoId, apiBase);
          return;
        }
        if (videoId) {
          const serverContent = await loadSavedContent(videoId, apiBase);
          if (serverContent?.summary) return;
          if (serverContent?.transcript.length) { void generateSummary(serverContent.transcript, false); return; }
        }
        if (transcript.length) void generateSummary(transcript, false);
      })();
    }}/>}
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
