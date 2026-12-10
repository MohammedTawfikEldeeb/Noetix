import { useEffect, useMemo, useRef, useState } from 'react';
import { Sparkles, Search, Download, FileText, FileUp, ListVideo, MessageCircle, StickyNote, Highlighter, RotateCw, Play, ChevronDown, WandSparkles, Settings2, Send, Check, Plus } from 'lucide-react';
import type { Session } from '@supabase/supabase-js';
import { AccountSettings } from '../../auth/components/AccountSettings';
import { UploadPdfButton } from '../../../shared/components/UploadPdfButton';
import { configuredApiBase, getApiBase } from '../../auth/services/auth.service';
import { ChatMessageRow, ChatThinkingRow } from '../../chat/components/ChatMessage';
import { ChatStarterList, VIDEO_STARTERS } from '../../chat/components/ChatStarters';
import { AskAnything } from '../../chat/components/AskAnything';
import * as chatApi from '../../chat/services/chat.api';
import type { ChatMessageItem } from '../../chat/types/chat.types';
import { cacheInBackground, patchContentArtifacts, patchContentUserData, readContentCache } from '../../content/cache/content-cache.client';
import { useActivePage } from '../../content/hooks/useActivePage';
import { getYoutubeContent } from '../../content/services/content.api';
import { ExportDialog } from '../../exports/components/ExportDialog';
import type { ExportData } from '../../exports/services/export-plan';
import type { ExportDestination, ExportScope } from '../../exports/services/markdown-export';
import { takePendingExport } from '../../exports/services/pending-export.store';
import * as notesApi from '../../notes/services/notes.api';
import type { Note } from '../../notes/types/note.types';
import { getCachedPreferencesSync, loadPreferences, subscribeToPreferences } from '../../preferences/services/preferences.service';
import { SummaryResponseCard } from '../../summaries/components/SummaryResponse';
import { SummaryLanguageNotice } from '../../summaries/components/SummaryLanguageNotice';
import { streamVideoSummary } from '../../summaries/services/summary.api';
import { streamYoutubeTranscript } from '../../transcripts/services/transcript.api';
import type { Segment } from '../../transcripts/types/transcript.types';
import { transcriptContextAt } from '../../transcripts/utils/transcript.utils';
import { WebPagePanel } from '../../webpage/components/WebPagePanel';
import { SlidesSheet } from '../../slides/components/SlidesSheet';
import { SlidesTopButton } from '../../slides/components/SlidesTopButton';
import { listDecks } from '../../slides/services/slides.api';
import type { SlideLength, SlideTheme } from '../../preferences/types/preferences.types';
import { PdfPanel } from '../../pdf/components/PdfPanel';
import { openReaderHome, readerUrl } from '../../pdf/reader/reader-bridge';
import { saveLocalPdf } from '../../pdf/services/local-pdf.store';
import { showableVideoSummary, cacheVideoSummary, cacheVideoTranscript, cacheYoutubeContent, videoResourceKey } from '../cache/video-cache';
import { latestConversation } from '../../content/cache/content-cache.selectors';
import { normalizePanelAction, subscribePendingSources } from '../services/panel-actions';
import { readCurrentVideoTime, seekVideo } from '../services/youtube-player.client';
import type { PanelTab } from '../types/video.types';
import { SourceHeader } from '../../../shared/components/SourceHeader';
import { NoCaptionsState } from './NoCaptionsState';
import { VideoHighlights } from './VideoHighlights';
import { useTranscriptHighlighter } from './useTranscriptHighlighter';
import type { Highlight, HighlightColor } from '../../highlights/types/highlight.types';
import type { HighlightSaveRequest } from '../../highlights/ui/transcript-highlighter';
import { readHighlightColor, rememberHighlightColor } from '../services/highlight-color.storage';
import { VIDEO_HIGHLIGHTS_CHANGED } from '../services/video-highlight.messages';
import { removeVideoHighlight, saveVideoHighlight } from '../services/video-highlights.api';
import { NoteCard } from '../../notes/components/NoteCard';
import { StartState } from '../../../shared/components/StartState';
import { errorMessage } from '../../../shared/utils/guards';
import { ApiRequestError, billingErrorCode } from '../../../infrastructure/api/api-errors';
import { UpgradeNotice } from '../../models/components/UpgradeNotice';
import { UpgradeDialog } from '../../models/components/UpgradeDialog';
import { errorAction } from '../../models/utils/error-action';
import { ModelBar } from '../../models/components/ModelBar';
import { containsArabic, formatTimestamp } from '../../../shared/utils/text';
import { getActiveTabId } from '../../../shared/utils/tabs';
import { canonicalUrl, classifyPage, displayVideoTitle, uploadedPdfUrl, youtubeVideoId } from '../../../shared/utils/url';
import brandWordmark from '../../../../../assets/fullword_notix_withoutbackground.png';
import videoPreview from '../../../../../assets/youtube-learning-thumbnail.png';

// Worded with "unavailable" so the Transcript tab shows it as a status card.
const NO_TRANSCRIPT_MESSAGE = 'Transcript unavailable: this video has no transcript, so Noetix can’t summarize it.';

const NO_CAPTIONS_APOLOGY = {
  Summary: 'This video has no transcript, so Noetix can’t summarize it. Try another video and we’ll take it from there.',
  Transcript: 'This video has no transcript, so Noetix has nothing to show you here.',
  Highlights: 'This video has no transcript, so there is nothing to highlight.',
  Notes: 'This video has no transcript, so Noetix can’t take notes on it.',
  Chat: 'This video has no transcript, so Noetix can’t answer questions about it.',
};

type SavedVideo = { summary: string | null; summaryLanguage: string; transcript: Segment[] };

/**
 * YouTube workspace (Summary, Transcript, Highlights, Notes, Chat). Hands off to
 * `WebPagePanel` for ordinary webpages.
 *
 * This component owns UI state and orchestration only; data access lives in
 * feature services (API clients, cache client, player client, stores).
 */
export function VideoPanel({ session }: { session: Session }) {
  const [page, setPage] = useActivePage();
  const [status, setStatus] = useState('Ready when you are.');
  const [busy, setBusy] = useState(false);
  const [apiBase, setApiBase] = useState(configuredApiBase);
  const [activeTab, setActiveTab] = useState<PanelTab>('Summary');
  const [thumbnailFallbacks, setThumbnailFallbacks] = useState<Record<string, number>>({});
  const [transcript, setTranscript] = useState<Segment[]>([]);
  const [transcriptLoaded, setTranscriptLoaded] = useState(false);
  /** The video has no transcript, so nothing that reads the transcript can work. */
  const [noCaptions, setNoCaptions] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [chatPrompt, setChatPrompt] = useState('');
  const [contentId, setContentId] = useState<string | null>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const [highlights, setHighlights] = useState<Highlight[]>([]);
  const highlightColor = useRef<HighlightColor>('yellow');
  const [noteDraft, setNoteDraft] = useState('');
  const [noteDraftSource, setNoteDraftSource] = useState<'ai' | 'manual'>('manual');
  const [noteEditorOpen, setNoteEditorOpen] = useState(true);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [noteInstruction, setNoteInstruction] = useState('');
  const [noteStartSeconds, setNoteStartSeconds] = useState<number | null>(null);
  const [noteTimePinned, setNoteTimePinned] = useState(false);
  const [currentVideoSeconds, setCurrentVideoSeconds] = useState<number | null>(null);
  const [noteTranscriptContext, setNoteTranscriptContext] = useState('');
  const [noteError, setNoteError] = useState('');
  const [noteCause, setNoteCause] = useState<{ message: string; cause: unknown } | null>(null);
  const [chatCause, setChatCause] = useState<unknown>(null);
  const [transcriptCause, setTranscriptCause] = useState<unknown>(null);
  /** The plan refusal of the latest transcript load, readable by the caller that awaited it. */
  const transcriptRefusal = useRef('');
  const [aiNoteBusy, setAiNoteBusy] = useState(false);
  const [noteSaveBusy, setNoteSaveBusy] = useState(false);
  const noteDraftRef = useRef(noteDraft);
  noteDraftRef.current = noteDraft;
  const [noteDraftTrigger, setNoteDraftTrigger] = useState(0);
  const [chatMessages, setChatMessages] = useState<ChatMessageItem[]>([]);
  const chatHistoryRef = useRef<HTMLDivElement>(null);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [chatBusy, setChatBusy] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const initialPreferences = getCachedPreferencesSync(session.user.id);
  const [outputLanguage, setOutputLanguage] = useState(initialPreferences?.language ?? 'auto');
  const [defaultSummaryType, setDefaultSummaryType] = useState(initialPreferences?.video_summary_type ?? 'detailed');
  /** The output language the shown video summary was written in. */
  const [summaryLanguage, setSummaryLanguage] = useState<string>(initialPreferences?.language ?? 'auto');
  const [outputLanguageReady, setOutputLanguageReady] = useState(initialPreferences !== null);
  const [summary, setSummary] = useState('');
  const [summaryBusy, setSummaryBusy] = useState(false);
  // What "Auto" writes in: the transcript's language, or a summary written in it.
  const languageSample = useMemo(() => transcript.length
    ? transcript.slice(0, 80).map((segment) => segment.text).join(' ')
    : summaryLanguage === 'auto' ? summary.slice(0, 4000) : '', [transcript, summary, summaryLanguage]);
  const [summaryPreparing, setSummaryPreparing] = useState(false);
  const [summaryError, setSummaryError] = useState('');
  const [summaryCause, setSummaryCause] = useState<unknown>(null);
  const [cacheStale, setCacheStale] = useState(false);
  /** The saved copy could not be read, which is not the same as there being none. */
  const [savedLoadFailed, setSavedLoadFailed] = useState(false);
  const [cacheHydratedKey, setCacheHydratedKey] = useState('');
  const [exportRequest, setExportRequest] = useState<{ scope: ExportScope; destination?: ExportDestination; name?: string } | null>(null);
  // Handed to the webpage panel: a page cannot use the video transcript style.
  const [webpageSummaryType, setWebpageSummaryType] = useState(initialPreferences?.webpage_summary_type ?? 'detailed');
  const [exportNotice, setExportNotice] = useState<{ message: string; url?: string; linkLabel?: string } | null>(null);
  const [uploadBusy, setUploadBusy] = useState(false);
  const [slidesSheet, setSlidesSheet] = useState<{ mode: 'make' | 'browse'; theme: SlideTheme | null; length: SlideLength } | null>(null);
  const [decksCount, setDecksCount] = useState(0);
  // Set by the player's "Make slides" button; opens the sheet once this video is ready.
  const [slidesRequest, setSlidesRequest] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState('');
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const transcriptLoadPromise = useRef<Promise<Segment[] | null> | null>(null);
  const transcriptLoadedVideoId = useRef<string | null>(null);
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
  const languageRef = useRef(outputLanguage);
  const summaryTypeRef = useRef(defaultSummaryType);
  languageRef.current = outputLanguage;
  summaryTypeRef.current = defaultSummaryType;
  /** The account and page a summary is being prepared for, or '' when idle. */
  const summaryPreparingRef = useRef('');
  /** The account and video whose backend copy is on screen; the local cache must not replace it. */
  const savedShownKey = useRef('');
  const autoSummaryKey = useRef('');
  const refreshedVideoCacheKey = useRef('');
  const loadedConversationId = useRef<string | null>(null);
  // One GET /content/youtube per video while the panel shows it. Every caller (cache
  // revalidation, opening the summary) shares the same promise, in flight
  // or settled; it is dropped when the page changes, or the request fails.
  const savedContentRequests = useRef(new Map<string, Promise<SavedVideo | null>>());
  /** The account owns the local cache. A different account remounts the panel (see `SidePanel`). */
  const cacheOwner = session.user.id;
  const currentOwner = useRef<string>(cacheOwner);
  currentOwner.current = cacheOwner;
  const summaryInFlight = useRef(false);
  const forceTranscriptRefresh = useRef(false);
  const cacheHydratedHasTranscript = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const fresh = getCachedPreferencesSync(session.user.id);
    if (fresh) {
      setOutputLanguage(fresh.language);
      setDefaultSummaryType(fresh.video_summary_type);
      setWebpageSummaryType(fresh.webpage_summary_type);
      setOutputLanguageReady(true);
      return () => { cancelled = true; };
    }
    setOutputLanguageReady(false);
    void loadPreferences(apiBase, session.user.id).then(({ preferences }) => {
      if (cancelled) return;
      setOutputLanguage(preferences.language);
      setDefaultSummaryType(preferences.video_summary_type);
      setWebpageSummaryType(preferences.webpage_summary_type);
    }).finally(() => {
      if (!cancelled) setOutputLanguageReady(true);
    });
    return () => { cancelled = true; };
  }, [session.user.id, apiBase]);

  // Preference changes from settings, another panel, or the web app all arrive
  // here once the backend has stored them; cached/auto-summary effects reload.
  useEffect(() => {
    return subscribeToPreferences(session.user.id, (preferences) => {
      setWebpageSummaryType(preferences.webpage_summary_type);
      const changedLanguage = preferences.language !== languageRef.current;
      const changedSummaryType = preferences.video_summary_type !== summaryTypeRef.current;
      if (changedLanguage) setOutputLanguage(preferences.language);
      if (changedSummaryType) setDefaultSummaryType(preferences.video_summary_type);
      if (changedLanguage || changedSummaryType) {
        savedContentRequests.current.clear(); // the saved summary depends on both
        refreshedVideoCacheKey.current = '';
        savedShownKey.current = '';
        setSummary('');
        setSummaryError('');
            autoSummaryKey.current = '';
      }
    });
  }, [session.user.id]);

  useEffect(() => {
    const history = chatHistoryRef.current;
    if (history) history.scrollTo({ top: history.scrollHeight, behavior: 'smooth' });
  }, [chatMessages, chatBusy]);

  useEffect(() => {
    void getApiBase().then(setApiBase);
    const unsubscribe = subscribePendingSources(async (pendingSource) => {
      const url = pendingSource.url;
      const action = normalizePanelAction(pendingSource.action);
      // "Make slides" in the player's toolbar: open the slides as soon as the video is in the library.
      if (pendingSource.action === 'Slides') setSlidesRequest(url);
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
            setNoteTimePinned(timestamp !== null);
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
      setPage(classifyPage(url, pendingSource.title ?? ''));
      if (pendingSource.autoProcess) setApiBase(await getApiBase());
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!contentId || page?.type !== 'youtube') return;
    void takePendingExport(page.url).then((intent) => { if (intent) setExportRequest(intent); });
  }, [contentId, page?.url, page?.type]);

  useEffect(() => {
    if (!page?.url) return;
    const pageAction = pendingPanelAction.current?.url === page.url ? pendingPanelAction.current : null;
    setTranscript([]);
    transcriptLoadedVideoId.current = null;
    setTranscriptLoaded(false);
    setNoCaptions(false);
    setSummary('');
    setSummaryError('');
    setContentId(null);
    setNotes([]);
    setHighlights([]);
    highlighter.close();
    setNoteStartSeconds(pageAction?.action === 'Notes' ? pageAction.timestamp : null);
    setNoteTimePinned(pageAction?.action === 'Notes' && pageAction.timestamp !== null);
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
    setChatMessages([]);
    setConversationId(null);
    loadedConversationId.current = null;
    savedContentRequests.current.clear();
    refreshedVideoCacheKey.current = '';
    savedShownKey.current = '';
    setSavedLoadFailed(false);
    if (pageAction) pendingPanelAction.current = null;
  }, [page?.url]);

  // Revalidate saved backend data immediately on video/account open, in parallel with
  // preferences and local cache hydration instead of waiting behind them.
  useEffect(() => {
    const videoId = youtubeVideoId(page?.url);
    const userId = session.user.id;
    if (!videoId) return;
    const refreshKey = `${userId}:${videoId}`;
    if (refreshedVideoCacheKey.current === refreshKey) return;
    refreshedVideoCacheKey.current = refreshKey;
    void loadSavedContent(videoId, apiBase).catch(() => {
      if (refreshedVideoCacheKey.current === refreshKey) refreshedVideoCacheKey.current = '';
    });
  }, [page?.url, session.user.id, apiBase]);

  // Instant first paint from the local cache; backend-owned data is revalidated in parallel above.
  useEffect(() => {
    const videoId = youtubeVideoId(page?.url);
    if (!videoId || !outputLanguageReady) return;
    const owner = cacheOwner;
    let cancelled = false;
    const hydratedKey = `${owner}:${videoId}:${outputLanguage}:${defaultSummaryType}`;
    void (async () => {
      try {
        const { artifacts, userData } = await readContentCache(owner, videoResourceKey(videoId));
        if (cancelled || currentPageUrl.current !== page?.url) return;
        const hasCachedTranscript = Boolean(artifacts?.value.transcript?.segments.length);
        cacheHydratedHasTranscript.current = hasCachedTranscript ? videoId : null;
        if (artifacts || userData) {
          const cached = artifacts?.value;
          setCacheStale(Boolean(artifacts?.stale));
          // The backend may have answered first; the cache then only fills what is still empty.
          const savedShown = savedShownKey.current === `${owner}:${videoId}`;
          if (!savedShown) setContentId(cached?.metadata.contentId ?? userData?.value.contentId ?? null);
          const cachedTitle = cached?.metadata.title;
          if (cachedTitle) setPage((current) => current && current.url === page?.url ? { ...current, title: cachedTitle } : current);
          if (cached?.transcript?.segments.length) {
            setTranscript(cached.transcript.segments);
            transcriptLoadedVideoId.current = videoId;
            setTranscriptLoaded(true);
          }
          const shown = showableVideoSummary(cached, { summaryType: defaultSummaryType, language: outputLanguage });
          if (!savedShown) {
            setSummary(shown?.text ?? '');
            setSummaryLanguage(shown?.language ?? outputLanguage);
          } else if (shown) setSummary((current) => current || shown.text);
          if (userData && !savedShown) {
            setNotes(userData.value.notes);
            setHighlights(userData.value.highlights);
            const conversation = latestConversation(userData.value);
            setConversationId(conversation?.id ?? null);
            if (conversation) setChatMessages(conversation.messages);
          }
          setStatus(artifacts?.stale ? 'Showing saved video data while refreshing…' : 'Showing saved video data.');
        }
      } catch (error) {
        console.warn('[Noetix] Video cache read failed:', errorMessage(error, String(error)));
      } finally {
        if (!cancelled) setCacheHydratedKey(hydratedKey);
      }
    })();
    return () => { cancelled = true; };
  }, [page?.url, session.user.id, outputLanguageReady, outputLanguage, defaultSummaryType]);

  useEffect(() => {
    if (!page?.url || page.type !== 'youtube' || summary || cacheHydratedKey !== `${cacheOwner}:${youtubeVideoId(page.url)}:${outputLanguage}:${defaultSummaryType}`) return;
    const key = `${cacheOwner}:${apiBase}:${page.url}`;
    if (autoSummaryKey.current === key) return;
    autoSummaryKey.current = key;
    void openSummary(false);
  }, [page?.url, page?.type, apiBase, summary, cacheOwner, cacheHydratedKey, outputLanguage, defaultSummaryType]);

  useEffect(() => {
    if ((activeTab === 'Transcript' || activeTab === 'Highlights' || activeTab === 'Chat' || activeTab === 'Notes') && page?.type === 'youtube' && !transcriptLoaded && !busy) {
      void loadTranscript(page.url, apiBase);
    }
  }, [activeTab, page?.url, page?.type, transcriptLoaded, busy, apiBase]);

  // Chat history is fetched lazily, when the Chat tab is opened.
  useEffect(() => {
    if (activeTab !== 'Chat' || !conversationId || chatBusy || loadedConversationId.current === conversationId) return;
    const requestedId = conversationId;
    const videoId = youtubeVideoId(page?.url);
    loadedConversationId.current = requestedId;
    void chatApi.getConversationMessages(apiBase, requestedId).then((messages) => {
      if (loadedConversationId.current !== requestedId) return;
      setChatMessages(messages);
      if (videoId) cacheInBackground(patchContentUserData(session.user.id, videoResourceKey(videoId), [{ op: 'setMessages', conversationId: requestedId, messages }]), 'chat history');
    }).catch((error: unknown) => {
      if (loadedConversationId.current === requestedId) loadedConversationId.current = null;
      setStatus(errorMessage(error, 'Could not load this conversation.'));
    });
  }, [activeTab, conversationId, chatBusy, session.user.id, apiBase, page?.url]);

  useEffect(() => {
    if (activeTab !== 'Notes' || page?.type !== 'youtube') return;
    if (skipNextNoteAutocapture.current) {
      skipNextNoteAutocapture.current = false;
      return;
    }
    void captureVideoMoment(false);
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

  // Notes and chat need the video saved in the account.
  const canUseVideo = Boolean(contentId);

  useEffect(() => {
    if (!autoDraftNote.current || activeTab !== 'Notes' || !page?.url || !canUseVideo || !transcriptLoaded || noteStartSeconds === null) return;
    if (transcriptLoadedVideoId.current !== youtubeVideoId(page.url)) return;
    autoDraftNote.current = false;
    void draftAiNote(true);
  }, [activeTab, page?.url, canUseVideo, transcriptLoaded, noteStartSeconds, noteDraftTrigger]);

  useEffect(() => {
    if (activeTab !== 'Notes' || !canUseVideo || !noteEditorOpen || !noteDraft.trim() || noteDraftSource !== 'manual' || aiNoteBusy || noteSaveBusy) return;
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
  }, [activeTab, canUseVideo, noteEditorOpen, noteDraft, noteDraftSource, aiNoteBusy, noteSaveBusy, editingNoteId]);

  async function fetchSavedContent(videoId: string, base = apiBase): Promise<SavedVideo | null> {
    const userId = session.user.id;
    const saved = await getYoutubeContent(base, videoId);
    // An answer that arrives after the panel moved on belongs to another video or account.
    if (currentOwner.current !== userId || youtubeVideoId(currentPageUrl.current) !== videoId) return null;
    setSavedLoadFailed(false);
    if (!saved) return null;
    savedShownKey.current = `${userId}:${videoId}`;
    setContentId(saved.id);
    if (saved.summary?.text) {
      setSummary(saved.summary.text);
      setSummaryLanguage(saved.summary.output_language ?? 'auto');
    }
    const savedTranscript = saved.transcript?.segments ?? [];
    if (savedTranscript.length) {
      setTranscript(savedTranscript);
      transcriptLoadedVideoId.current = videoId;
      setTranscriptLoaded(true);
    }
    setNotes(saved.notes);
    setHighlights(saved.highlights);
    const conversation = saved.conversations[0];
    if (conversation) setConversationId(conversation.id);
    cacheInBackground(cacheYoutubeContent(userId, videoId, saved, {
      summaryType: defaultSummaryType,
      language: outputLanguage,
      fallbackTitle: page?.title ?? 'YouTube video',
    }), 'saved video');
    setCacheStale(false);
    return { summary: saved.summary?.text ?? null, summaryLanguage: saved.summary?.output_language ?? 'auto', transcript: savedTranscript };
  }

  function loadSavedContent(videoId: string, base = apiBase): Promise<SavedVideo | null> {
    const userId = session.user.id;
    const key = `${userId}:${videoId}`;
    const pending = savedContentRequests.current.get(key);
    if (pending) return pending;
    const request = fetchSavedContent(videoId, base).catch((error: unknown) => {
      console.warn('[Noetix] Could not load the saved video:', errorMessage(error, String(error)));
      if (savedContentRequests.current.get(key) === request) savedContentRequests.current.delete(key);
      throw error;
    });
    savedContentRequests.current.set(key, request);
    return request;
  }

  async function loadTranscript(url: string, base: string, backgroundRefresh = false, skipCacheRead = false): Promise<Segment[] | null> {
    if (transcriptLoadPromise.current) return transcriptLoadPromise.current;
    const request = (async (): Promise<Segment[] | null> => {
      const videoId = youtubeVideoId(url);
      if (!videoId) { setStatus('Open a YouTube video to load its transcript.'); return null; }
      const forceRefresh = forceTranscriptRefresh.current;
      forceTranscriptRefresh.current = false;
      const cached = skipCacheRead ? null : await readContentCache(cacheOwner, videoResourceKey(videoId)).catch(() => null);
      const cachedSegments = cached?.artifacts?.value.transcript?.segments ?? [];
      if (cachedSegments.length && !cached?.artifacts?.stale && !forceRefresh) {
        // A fresh cached transcript is used as is; no network request.
        setTranscript(cachedSegments);
        transcriptLoadedVideoId.current = videoId;
        setTranscriptLoaded(true);
        return cachedSegments;
      }
      const hadCachedTranscript = cachedSegments.length > 0;
      if (!hadCachedTranscript && !backgroundRefresh) { setTranscript([]); transcriptLoadedVideoId.current = null; setSummary(''); }
      setSummaryError(''); setBusy(true); if (!hadCachedTranscript) setStatus('Loading transcript…');
      setTranscriptCause(null); transcriptRefusal.current = ''; setNoCaptions(false);
      try {
        const loaded = await streamYoutubeTranscript(base, videoId, {
          onStage: setStatus,
          onChunk: (segments) => { if (!hadCachedTranscript) setTranscript((previous) => [...previous, ...segments]); },
        });
        if (!loaded) {
          // Without a final result the stream is incomplete; stop the auto-retry loop.
          setTranscriptLoaded(true);
          if (!hadCachedTranscript) setStatus('Could not load this transcript.');
          return null;
        }
        const { segments, result } = loaded;
        transcriptLoadedVideoId.current = videoId;
        setTranscriptLoaded(true);
        setTranscript(segments);
        cacheVideoTranscript(cacheOwner, videoId, { language: result.language ?? null, segments }, result.title);
        setCacheStale(false);
        if (result.content_id) setContentId(result.content_id);
        if (result.title) setPage((current) => current ? { ...current, title: result.title ?? current.title } : current);
        setStatus(`Transcript ready${result.language ? ` · ${result.language}` : ''}.`);
        return segments.length ? segments : null;
      } catch (error) {
        const noTranscript = error instanceof ApiRequestError && error.code === 'TRANSCRIPT_UNAVAILABLE';
        if (noTranscript) transcriptRefusal.current = NO_TRANSCRIPT_MESSAGE;
        // The panel may have moved to another video while this one was loading.
        if (noTranscript && !hadCachedTranscript && youtubeVideoId(currentPageUrl.current) === videoId) setNoCaptions(true);
        if (billingErrorCode(error)) {
          transcriptRefusal.current = errorMessage(error, 'You’ve reached your transcript limit.');
          setTranscriptCause(error);
        }
        if (hadCachedTranscript) setCacheStale(true);
        setStatus(hadCachedTranscript ? 'Could not refresh this video; showing the saved copy.' : noTranscript ? NO_TRANSCRIPT_MESSAGE : errorMessage(error, 'Could not load this transcript.'));
        setTranscriptLoaded(true);
        return null;
      } finally { setBusy(false); }
    })();
    transcriptLoadPromise.current = request;
    try { return await request; }
    finally { if (transcriptLoadPromise.current === request) transcriptLoadPromise.current = null; }
  }


  async function generateSummary(sourceTranscript = transcript, forceRegenerate = false) {
    if (!page || !sourceTranscript.length || summaryBusy || summaryInFlight.current) return;
    summaryInFlight.current = true;
    // A failed attempt must not take away the summary that was already there.
    const previous = { text: summary, language: summaryLanguage };
    setSummaryLanguage(outputLanguage);
    setSummary(''); setSummaryError(''); setSummaryCause(null); setSummaryBusy(true);
    try {
      const generatedSummary = await streamVideoSummary(apiBase, {
        videoTitle: displayVideoTitle(page.title),
        sourceUrl: page.url,
        summaryType: defaultSummaryType,
        forceRegenerate,
        userId: session.user.id,
      }, (delta) => setSummary((current) => current + delta));
      if (!generatedSummary) { setSummary(previous.text); setSummaryLanguage(previous.language); return; }
      const videoId = youtubeVideoId(page.url);
      if (videoId) {
        cacheVideoSummary(cacheOwner, videoId, { summaryType: defaultSummaryType, language: outputLanguage, transcript: sourceTranscript, text: generatedSummary });
      }
    } catch (error) {
      setSummary(previous.text); setSummaryLanguage(previous.language);
      setSummaryError(errorMessage(error, 'Could not generate the summary.'));
      setSummaryCause(error);
    } finally { summaryInFlight.current = false; setSummaryBusy(false); }
  }

  async function openSummary(activateTab = true) {
    if (activateTab) setActiveTab('Summary');
    const preparingKey = `${cacheOwner}:${page?.url ?? ''}`;
    if (summary || summaryBusy || summaryPreparingRef.current === preparingKey) return;
    if (!page || page.type !== 'youtube') {
      setSummaryError('Open a YouTube video to create a transcript-based summary.');
      return;
    }
    summaryPreparingRef.current = preparingKey;
    setSummaryPreparing(true);
    setSummaryError('');
    setSavedLoadFailed(false);
    const movedOn = () => currentOwner.current !== cacheOwner || currentPageUrl.current !== page.url;
    try {
      const videoId = youtubeVideoId(page.url);
      let savedContent: SavedVideo | null = null;
      if (videoId) {
        try {
          savedContent = await loadSavedContent(videoId, apiBase);
        } catch {
          // Generating now could spend an allowance on a summary the account already has.
          if (!movedOn()) {
            setSavedLoadFailed(true);
            setSummaryError('We couldn’t load your saved summary. Check your connection and try again.');
          }
          return;
        }
        if (movedOn()) return;
        if (savedContent?.summary) { setSummary(savedContent.summary); setSummaryLanguage(savedContent.summaryLanguage); }
      }
      const skipCacheRead = Boolean(videoId)
        && cacheHydratedKey.startsWith(`${cacheOwner}:${videoId}:`)
        && cacheHydratedHasTranscript.current !== videoId;
      const transcriptForSummary = transcriptLoadPromise.current
        ? await transcriptLoadPromise.current
        : savedContent?.transcript.length ? savedContent.transcript : transcript.length ? transcript : await loadTranscript(page.url, apiBase, false, skipCacheRead);
      if (!transcriptForSummary?.length) {
        if (!savedContent?.summary) setSummaryError(transcriptRefusal.current || 'We couldn’t create a summary for this video. Captions may be unavailable, or the video service may be temporarily unreachable.');
        return;
      }
      if (!savedContent?.summary) await generateSummary(transcriptForSummary);
    } finally {
      if (summaryPreparingRef.current === preparingKey) {
        summaryPreparingRef.current = '';
        setSummaryPreparing(false);
      }
    }
  }

  async function captureVideoMoment(pin = true) {
    setNoteError('');
    try {
      const seconds = await readCurrentVideoTime();
      if (seconds === null) {
        setNoteError('Couldn’t read the YouTube player time. Keep the video open and try again.');
        return;
      }
      setCurrentVideoSeconds(seconds);
      setNoteStartSeconds(seconds);
      if (pin) setNoteTimePinned(true);
    } catch (error) {
      setNoteError(errorMessage(error, 'Couldn’t read the YouTube player time.'));
    }
  }

  async function draftAiNote(queuedRequest = false) {
    if (!contentId || (aiNoteBusy && !queuedRequest)) return;
    // Use the pinned moment if the user explicitly clicked Mark or came from the YouTube toolbar;
    // otherwise read the live YouTube player time right now so it matches where they are watching.
    let seconds = noteTimePinned && noteStartSeconds !== null ? noteStartSeconds : await readCurrentVideoTime();
    if (seconds === null) seconds = currentVideoSeconds ?? noteStartSeconds;
    if (seconds === null) {
      setNoteError('Capture a timestamp from the YouTube player before drafting an AI note.');
      return;
    }
    setCurrentVideoSeconds(seconds);
    setNoteStartSeconds(seconds);
    setNoteTimePinned(true);
    const requestKey = `${page?.url ?? ''}:${contentId}:${Date.now()}`;
    noteDraftRequestKey.current = requestKey;
    setAiNoteBusy(true);
    setNoteError('');
    try {
      const instruction = noteInstruction.trim();
      const result = await notesApi.draftVideoNote(apiBase, contentId, { startSeconds: seconds, instruction });
      if (noteDraftRequestKey.current !== requestKey) return;
      setNoteDraft(result.body);
      setNoteDraftSource('ai');
      setNoteEditorOpen(false);
      const sourceText = result.source_text ?? transcriptContextAt(seconds, transcript);
      setNoteTranscriptContext(sourceText);
      await saveNote(result.body, sourceText, seconds);
    } catch (error) {
      if (noteDraftRequestKey.current === requestKey) {
        setNoteEditorOpen(true);
        setNoteError(errorMessage(error, 'Could not draft this note.'));
        setNoteCause({ message: errorMessage(error, 'Could not draft this note.'), cause: error });
      }
    } finally { if (noteDraftRequestKey.current === requestKey) setAiNoteBusy(false); }
  }

  async function saveNote(bodyOverride?: string, sourceTextOverride?: string, startSecondsOverride?: number | null) {
    const body = (bodyOverride ?? noteDraft).trim();
    if (!contentId || !body || noteSaveBusy) {
      if (!contentId) setNoteError('Load this video’s transcript before saving notes.');
      return;
    }
    setNoteSaveBusy(true);
    try {
      setNoteError('');
      const isUpdate = editingNoteId !== null;
      const resolvedStartSeconds = startSecondsOverride !== undefined
        ? startSecondsOverride
        : (noteTimePinned ? noteStartSeconds : (currentVideoSeconds ?? noteStartSeconds ?? await readCurrentVideoTime()));
      const saved = isUpdate
        ? await notesApi.updateNote(apiBase, editingNoteId, body)
        : await notesApi.createNote(apiBase, contentId, {
          body,
          start_seconds: resolvedStartSeconds,
          source_text: (sourceTextOverride ?? noteTranscriptContext) || null,
          instruction: noteInstruction.trim() || null,
        });
      setNotes((current) => isUpdate ? current.map((note) => note.id === saved.id ? saved : note) : [...current, saved]);
      const videoId = youtubeVideoId(page?.url);
      if (videoId) cacheInBackground(patchContentUserData(session.user.id, videoResourceKey(videoId), [{ op: 'upsertNote', note: saved }]), 'note');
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
        setNoteTimePinned(false);
        setNoteTranscriptContext('');
        setEditingNoteId(null);
        setNoteEditorOpen(false);
      }
    } catch (error) { setNoteError(errorMessage(error, 'Could not save note.')); setNoteCause({ message: errorMessage(error, 'Could not save note.'), cause: error }); }
    finally { setNoteSaveBusy(false); }
  }

  function beginNewNote() {
    setEditingNoteId(null);
    setNoteDraft('');
    setNoteDraftSource('manual');
    setNoteInstruction('');
    setNoteStartSeconds(null);
    setNoteTimePinned(false);
    setNoteTranscriptContext('');
    setNoteError('');
    setNoteEditorOpen(true);
    void captureVideoMoment(false);
  }

  function editSavedNote(note: Note) {
    setEditingNoteId(note.id);
    setNoteDraft(note.body);
    setNoteDraftSource('manual');
    setNoteInstruction(note.instruction ?? '');
    setNoteStartSeconds(note.start_seconds ?? null);
    setNoteTimePinned(true);
    setNoteTranscriptContext(note.source_text ?? '');
    setNoteError('');
    setNoteEditorOpen(true);
  }

  async function jumpToTimestamp(seconds: number) {
    try {
      await seekVideo(seconds);
    } catch (error) {
      setStatus(errorMessage(error, 'Couldn’t jump to that moment.'));
    }
  }

  async function jumpToNote(note: Note) {
    if (note.start_seconds === null || note.start_seconds === undefined) return;
    try { await seekVideo(note.start_seconds); }
    catch (error) { setNoteError(errorMessage(error, 'Couldn’t jump to this note.')); }
  }

  async function deleteNote(noteId: string) {
    try {
      await notesApi.deleteNote(apiBase, noteId);
      setNotes((current) => current.filter((note) => note.id !== noteId));
      const videoId = youtubeVideoId(page?.url);
      if (videoId) cacheInBackground(patchContentUserData(session.user.id, videoResourceKey(videoId), [{ op: 'removeNote', noteId }]), 'note removal');
    } catch (error) { setNoteError(errorMessage(error, 'Could not delete note.')); }
  }

  /** Tells the overlay on the YouTube page that highlights changed here. */
  async function notifyPlayer(videoId: string) {
    const tabId = await getActiveTabId();
    // The page may not have the content script yet; it loads fresh data when it opens anyway.
    if (tabId !== undefined) await chrome.tabs.sendMessage(tabId, { type: VIDEO_HIGHLIGHTS_CHANGED, videoId }).catch(() => undefined);
  }

  async function addHighlight(request: HighlightSaveRequest) {
    const videoId = youtubeVideoId(page?.url);
    if (!contentId || !videoId) throw new Error('Load this video’s transcript before highlighting.');
    const saved = await saveVideoHighlight(apiBase, contentId, request);
    highlightColor.current = saved.highlight.color;
    void rememberHighlightColor(saved.highlight.color);
    cacheInBackground(patchContentUserData(session.user.id, videoResourceKey(videoId), [
      { op: 'upsertHighlight', highlight: saved.highlight },
      ...(saved.note ? [{ op: 'upsertNote' as const, note: saved.note }] : []),
      ...(saved.removedNoteId ? [{ op: 'removeNote' as const, noteId: saved.removedNoteId }] : []),
    ]), 'highlight');
    void notifyPlayer(videoId);
    if (youtubeVideoId(currentPageUrl.current) !== videoId) return;
    setHighlights((current) => [...current.filter((item) => item.id !== saved.highlight.id), saved.highlight]);
    const replaced = saved.note?.id ?? saved.removedNoteId;
    if (replaced) setNotes((current) => [...current.filter((note) => note.id !== replaced), ...(saved.note ? [saved.note] : [])]);
  }

  async function removeHighlight(highlightId: string) {
    const videoId = youtubeVideoId(page?.url);
    await removeVideoHighlight(apiBase, highlightId);
    setHighlights((current) => current.filter((item) => item.id !== highlightId));
    if (!videoId) return;
    cacheInBackground(patchContentUserData(session.user.id, videoResourceKey(videoId), [{ op: 'removeHighlight', highlightId }]), 'highlight removal');
    void notifyPlayer(videoId);
  }

  const { highlighter, listRef, barSlot } = useTranscriptHighlighter({
    data: () => ({ segments: transcript, highlights, notes }),
    lastColor: () => highlightColor.current,
    save: addHighlight,
    remove: removeHighlight,
    onClickRow: (index) => { const segment = transcript[index]; if (segment) void jumpToTimestamp(segment.start_seconds); },
  });

  useEffect(() => { void readHighlightColor().then((color) => { highlightColor.current = color; }); }, []);

  useEffect(() => { highlighter.paint(); }, [activeTab, transcript, searchTerm, highlights, page?.url]);

  useEffect(() => { if (activeTab !== 'Transcript' && activeTab !== 'Highlights') highlighter.close(); }, [activeTab]);

  // Highlights added from the overlay on the YouTube player.
  useEffect(() => {
    const onMessage = (message: { type?: string; videoId?: string }) => {
      if (message?.type !== VIDEO_HIGHLIGHTS_CHANGED || !message.videoId || youtubeVideoId(currentPageUrl.current) !== message.videoId) return;
      savedContentRequests.current.clear();
      void loadSavedContent(message.videoId, apiBase).catch(() => undefined);
    };
    chrome.runtime.onMessage.addListener(onMessage);
    return () => chrome.runtime.onMessage.removeListener(onMessage);
  }, [apiBase, defaultSummaryType, outputLanguage]);

  async function sendChatMessage(body = chatPrompt) {
    const text = body.trim();
    if (!contentId || !text || chatBusy) return;
    setChatBusy(true);
    setChatCause(null);
    setChatPrompt('');
    setChatMessages((current) => [...current, { role: 'user', body: text }]);
    try {
      const appendDelta = (delta: string) => setChatMessages((current) => {
        const last = current[current.length - 1];
        if (last?.role === 'assistant') return [...current.slice(0, -1), { ...last, body: last.body + delta }];
        return [...current, { role: 'assistant', body: delta }];
      });
      const { answer, conversationId: resolvedConversationId } = await chatApi.sendChatMessage(apiBase, { contentId, conversationId, body: text, userId: session.user.id }, appendDelta);
      if (resolvedConversationId) {
        // The visible messages are already current; skip the lazy history fetch.
        loadedConversationId.current = resolvedConversationId;
        setConversationId(resolvedConversationId);
      }
      setChatMessages((current) => current[current.length - 1]?.role === 'assistant'
        ? current
        : [...current, { role: 'assistant', body: 'I couldn’t get a reply just now. Please try again.' }]);
      const videoId = youtubeVideoId(page?.url);
      if (videoId && resolvedConversationId) {
        cacheInBackground(patchContentUserData(session.user.id, videoResourceKey(videoId), [{
          op: 'appendMessages',
          conversationId: resolvedConversationId,
          title: text.slice(0, 120),
          messages: [{ role: 'user', body: text }, { role: 'assistant', body: answer }],
        }]), 'chat messages');
      }
    } catch (error) {
      setStatus(errorMessage(error, 'Could not send your message.'));
      // A used-up allowance is not a glitch: say so rather than asking them to retry.
      const refusal = billingErrorCode(error) ? errorMessage(error, '') : '';
      setChatCause(error);
      setChatMessages((current) => current[current.length - 1]?.role === 'assistant'
        ? current
        : [...current, { role: 'assistant', body: refusal || 'I couldn’t get a reply just now. Please try again.' }]);
    }
    finally { setChatBusy(false); }
  }

  async function handlePanelPdfPick(files: FileList | null) {
    const list = files ? Array.from(files) : [];
    if (!list.length || uploadBusy) return;
    setUploadError('');
    setUploadBusy(true);
    try {
      let first: { id: string; fileName: string } | null = null;
      let firstError = '';
      for (const file of list) {
        try {
          const saved = await saveLocalPdf(file);
          if (!first) first = saved;
        } catch (error) {
          if (!firstError) firstError = errorMessage(error, 'Could not open this PDF.');
        }
      }
      if (first) {
        const target = readerUrl(uploadedPdfUrl(first.id, first.fileName));
        const tabId = await getActiveTabId();
        if (tabId !== undefined) await chrome.tabs.update(tabId, { url: target });
        else await chrome.tabs.create({ url: target });
      } else if (firstError) {
        setUploadError(firstError);
      }
    } finally {
      setUploadBusy(false);
    }
  }

  /** Opens the export dialog; everything lands in Noetix/YouTube/<name>/. */
  function openExport(scope: ExportScope) {
    setExportNotice(null);
    setExportRequest({ scope });
  }

  const exportData: ExportData | null = page && page.type === 'youtube' ? {
    source: 'youtube',
    url: page.url,
    title: page.title,
    summary,
    transcript,
    notes,
    highlights,
    selectionSummaries: [],
  } : null;

  // Rows keep their place in the whole transcript, which is what highlights are built from.
  const shownTranscript = transcript.map((segment, index) => ({ segment, index }))
    .filter(({ segment }) => segment.text.toLowerCase().includes(searchTerm.toLowerCase()));
  const currentVideoId = youtubeVideoId(page?.url);

  // The slides badge: how many decks this video has, once it is in the library.
  useEffect(() => {
    setDecksCount(0);
    if (!currentVideoId || !contentId) return;
    let cancelled = false;
    void listDecks(apiBase, { videoId: currentVideoId }).then((items) => { if (!cancelled) setDecksCount(items.length); }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [apiBase, currentVideoId, contentId]);

  useEffect(() => {
    if (!slidesRequest || !contentId || !currentVideoId || page?.url !== slidesRequest) return;
    setSlidesRequest(null);
    void openSlides('browse');
    // openSlides only reads state that is already settled here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slidesRequest, contentId, currentVideoId, page?.url]);

  async function openSlides(mode: 'make' | 'browse') {
    const preferences = getCachedPreferencesSync(session.user.id) ?? (await loadPreferences(apiBase, session.user.id)).preferences;
    setSlidesSheet({ mode, theme: preferences.slide_theme, length: preferences.slide_length });
  }
  const thumbnailVariant = currentVideoId ? (thumbnailFallbacks[currentVideoId] ?? 0) : 2;
  const currentVideoThumbnail = currentVideoId && thumbnailVariant < 2
    ? `https://i.ytimg.com/vi/${currentVideoId}/${thumbnailVariant === 0 ? 'maxresdefault' : 'hqdefault'}.jpg`
    : videoPreview;
  // The apology says it all for a video without captions.
  const showStatusCard = !noCaptions && (cacheStale || status.startsWith('API:') || (activeTab === 'Transcript' && !busy && /failed|could not|unavailable|used|denied|error/i.test(status)));
  const webpageKey = page?.type === 'webpage' ? (() => { try { return canonicalUrl(page.url); } catch { return page.url; } })() : '';
  // Keyed without the #page=N hash, so jumping to a cited page does not reload the panel.
  if (page?.type === 'pdf') return <PdfPanel key={(() => { try { return canonicalUrl(page.url); } catch { return page.url; } })()} page={page} session={session} apiBase={apiBase} outputLanguage={outputLanguage} summaryType={webpageSummaryType}/>;
  if (page?.type === 'webpage') return <WebPagePanel key={webpageKey} page={page} session={session} apiBase={apiBase} outputLanguage={outputLanguage} summaryType={webpageSummaryType} onPdfDetected={() => setPage((current) => (current && current.url === page.url ? { ...current, type: 'pdf' } : current))}/>;
  if (page?.type === 'pdf-upload') return <main className="shell webpage-shell">
    <header className="topbar"><div className="brand-line"><span className="brand-wordmark"><img src={brandWordmark} alt="Noetix"/></span></div><div className="topbar-tools"><button className="icon-button" title="Settings" onClick={() => setSettingsOpen(true)}><Settings2 size={17}/></button><button className="profile-button" title={`Account: ${session.user.email || 'Noetix'}`} onClick={() => setSettingsOpen(true)}>{session.user.email?.[0]?.toUpperCase() || 'N'}</button></div></header>
    <section className="content-view webpage-content">
      <input ref={uploadInputRef} type="file" accept="application/pdf,.pdf" multiple hidden onChange={(event) => { void handlePanelPdfPick(event.target.files); event.target.value = ''; }}/>
      <StartState
        busy={uploadBusy}
        title={<>Drop a <mark>PDF</mark> to begin</>}
        action={<button type="button" className="primary-action" disabled={uploadBusy} onClick={() => uploadInputRef.current?.click()}><FileUp size={14}/>{uploadBusy ? 'Opening PDF…' : 'Choose PDF'}</button>}
      >
        Drop or choose a PDF in Noetix Reader on the left—or pick one right here. Once opened, you can highlight on the pages, summarize chapters, take notes, and ask AI with clickable page citations.
      </StartState>
      {uploadError && <p className="note-error" role="alert">{uploadError}</p>}
    </section>
    {settingsOpen && <AccountSettings apiBase={apiBase} userId={session.user.id} initialOutputLanguage={outputLanguage} onClose={() => setSettingsOpen(false)} onOutputLanguageChange={() => undefined}/>}
  </main>;
  if (page?.type === 'unsupported') return <main className="shell webpage-shell">
    <header className="topbar"><div className="brand-line"><span className="brand-wordmark"><img src={brandWordmark} alt="Noetix"/></span></div><div className="topbar-tools"><UploadPdfButton onClick={() => void openReaderHome(false)}/><button className="icon-button" title="Settings" onClick={() => setSettingsOpen(true)}><Settings2 size={17}/></button><button className="profile-button" title={`Account: ${session.user.email || 'Noetix'}`} onClick={() => setSettingsOpen(true)}>{session.user.email?.[0]?.toUpperCase() || 'N'}</button></div></header>
    <section className="content-view webpage-content">
      <StartState
        title={<>Open a page, video, or <mark>PDF</mark></>}
        action={<button type="button" className="primary-action" onClick={() => void openReaderHome(false)}><FileUp size={14}/>Upload a PDF</button>}
      >
        Browser settings, extension stores, and blank tabs are restricted by Chrome. Open any public webpage or YouTube video—or upload a local PDF directly into Noetix Reader.
      </StartState>
    </section>
    {settingsOpen && <AccountSettings apiBase={apiBase} userId={session.user.id} initialOutputLanguage={outputLanguage} onClose={() => setSettingsOpen(false)} onOutputLanguageChange={() => undefined}/>}
  </main>;
  return <main className="shell webpage-shell">
    <header className="topbar"><div className="brand-line"><span className="brand-wordmark"><img src={brandWordmark} alt="Noetix"/></span></div><div className="topbar-tools"><UploadPdfButton onClick={() => void openReaderHome(true)}/><SlidesTopButton count={decksCount} title={decksCount ? `Slides (${decksCount})` : 'Make slides'} disabled={!canUseVideo || !currentVideoId} onClick={() => void openSlides('browse')}/><button className="icon-button" title="Export everything" aria-label="Export everything" disabled={!exportData} onClick={() => openExport('all')}><Download size={17}/></button><button className="icon-button" title="Settings" onClick={() => setSettingsOpen(true)}><Settings2 size={17}/></button><button className="profile-button" title={`Account: ${session.user.email || 'Noetix'}`} onClick={() => setSettingsOpen(true)}>{session.user.email?.[0]?.toUpperCase() || 'N'}</button></div></header>
    <SourceHeader
      origin={transcript.length ? `YouTube · ${formatTimestamp(transcript[transcript.length - 1]!.start_seconds)}` : 'YouTube'}
      title={page ? displayVideoTitle(page.title) : 'Open a YouTube video'}
      image={{ src: currentVideoThumbnail, onError: () => { if (currentVideoId) setThumbnailFallbacks((current) => { const failedCount = current[currentVideoId] ?? 0; return failedCount < 2 ? { ...current, [currentVideoId]: failedCount + 1 } : current; }); } }}
    />
    <nav className="tabs webpage-tabs" aria-label="Video sections">{(['Summary', 'Transcript', 'Highlights', 'Notes', 'Chat'] as PanelTab[]).map((tab) => { const Icon = tab === 'Summary' ? FileText : tab === 'Transcript' ? ListVideo : tab === 'Highlights' ? Highlighter : tab === 'Notes' ? StickyNote : MessageCircle; return <button key={tab} className={activeTab === tab ? 'tab active' : 'tab'} onClick={() => { tab === 'Summary' ? void openSummary() : setActiveTab(tab); }}><Icon size={14}/>{tab}</button>; })}</nav>
    {exportNotice && <div className="export-notice" role="status">{exportNotice.message}{exportNotice.url && <a href={exportNotice.url} target="_blank" rel="noreferrer">{exportNotice.linkLabel ?? 'Open page'}</a>}</div>}
    {activeTab === 'Transcript' && <>
      <div className="transcript-tools"><label className="search-box"><Search size={15}/><input aria-label="Search transcript" placeholder="Search transcript" value={searchTerm} onChange={(event) => setSearchTerm(event.target.value)}/>{searchTerm && <button onClick={() => setSearchTerm('')}>×</button>}</label><button type="button" className="export-open-button" disabled={!transcript.length} onClick={() => openExport('transcript')}><Download size={13}/>Export</button><button type="button" className="tool-button" onClick={() => { forceTranscriptRefresh.current = true; setTranscript([]); setTranscriptLoaded(false); }} title="Reload transcript" aria-label="Reload transcript"><RotateCw size={13}/></button></div>
    </>}
    {showStatusCard && <section className="status-card"><span className="status-dot" />{status}</section>}
    <section ref={(element) => { listRef.current = activeTab === 'Transcript' ? element : null; }} className={`content-view webpage-content ${activeTab.toLowerCase()}`}>
      {noCaptions && !transcript.length && activeTab === 'Transcript' ? <NoCaptionsState>{NO_CAPTIONS_APOLOGY.Transcript}</NoCaptionsState>
       : activeTab === 'Transcript' ? shownTranscript.length ? shownTranscript.map(({ segment, index }) => <article className="segment" data-segment-index={index} key={`${segment.start_seconds}-${index}`}><time role="button" tabIndex={0} title="Play from here" onKeyDown={(event) => { if (event.key === 'Enter') void jumpToTimestamp(segment.start_seconds); }}><Play size={10} fill="currentColor"/>{formatTimestamp(segment.start_seconds)}</time><p data-segment-text dir={containsArabic(segment.text) ? 'rtl' : 'ltr'}>{segment.text}</p></article>) : <StartState busy={!transcriptLoaded} title={transcriptLoaded ? <>No <mark>transcript</mark> here</> : <>Reading the <mark>transcript</mark></>}>{transcriptLoaded ? (searchTerm && transcript.length ? 'Nothing matches your search.' : 'This video doesn’t have an accessible transcript.') : 'This takes a few seconds.'}</StartState>
       : activeTab === 'Highlights' ? <VideoHighlights highlights={highlights} notes={notes} onJump={(seconds) => void jumpToTimestamp(seconds)} onEdit={highlighter.edit} onDelete={(id) => void removeHighlight(id).catch((error: unknown) => setStatus(errorMessage(error, 'Could not remove highlight.')))} onExport={() => openExport('highlights')}/>
       : activeTab === 'Summary' ? <div className="summary-live">
          {!transcript.length ? (summaryPreparing || busy
            ? <StartState busy title={<>Reading the <mark>video</mark></>}>Gathering the transcript before summarizing it.</StartState>
            : noCaptions ? <NoCaptionsState>{NO_CAPTIONS_APOLOGY.Summary}</NoCaptionsState>
            : <StartState title={<>No <mark>summary</mark> yet</>} action={savedLoadFailed ? <button type="button" className="primary-action" onClick={() => void openSummary()}><RotateCw size={13}/>Try again</button> : undefined}>{summaryError || (page?.type === 'youtube' ? 'We couldn’t create a summary for this video. Try again in a moment.' : 'Open a YouTube video to create a summary.')}</StartState>
          ) : <>
            {summaryError && <div className="summary-error" role="alert"><strong>{savedLoadFailed ? 'Couldn’t load summary' : 'Couldn’t generate summary'}</strong><span>{summaryError}</span>{savedLoadFailed ? <button type="button" className="primary-action" onClick={() => void openSummary()}><RotateCw size={13}/>Try again</button> : errorAction(summaryCause) ? <UpgradeNotice error={summaryCause}/> : <small>Please try again in a moment.</small>}</div>}
            {summary && !summaryBusy && <div className="webpage-export-row summary-actions-row"><button type="button" className="export-open-button" onClick={() => openExport('summary')}><Download size={13}/>Export</button></div>}
            {summary && !summaryBusy && <SummaryLanguageNotice summaryLanguage={summaryLanguage} language={outputLanguage} onSummarize={() => void generateSummary(transcript, false)}/>}
            {summary || summaryBusy
              ? <SummaryResponseCard type="video" text={summary} isStreaming={summaryBusy} onTimestamp={(seconds) => void jumpToTimestamp(seconds)} onRegenerate={() => void generateSummary(transcript, true)}/>
              : <StartState title={<>Skip to what <mark>matters</mark></>} action={<button type="button" className="primary-action" onClick={() => void generateSummary(transcript, false)} disabled={summaryPreparing}><WandSparkles size={14}/>Summarize video</button>}>{defaultSummaryType === 'quick' ? 'A short overview with the takeaways worth keeping.' : defaultSummaryType === 'transcript' ? 'A walkthrough of the video, moment by moment.' : 'A detailed guide to the whole video, grounded in its transcript.'}</StartState>}
            {!!summary && !summaryBusy && <AskAnything language={outputLanguage} sample={summary} onOpen={() => setActiveTab('Chat')}/>}
          </>}
       </div>
       : noCaptions && !contentId ? <NoCaptionsState>{NO_CAPTIONS_APOLOGY[activeTab === 'Notes' ? 'Notes' : 'Chat']}</NoCaptionsState>
       : activeTab === 'Notes' ? <div className="notes-workspace">
          <div className="notes-list-heading"><h2>Notes</h2><span>{notes.length}</span><div className="notes-list-actions"><button className="notes-export-button" type="button" onClick={() => openExport('notes')} disabled={!notes.some((note) => note.body.trim())}><Download size={13}/>Export</button>{!noteEditorOpen && <button className="notes-export-button" type="button" onClick={beginNewNote}><Plus size={13}/>New note</button>}</div></div>
          {aiNoteBusy ? <section className="note-processing-card" role="status" aria-live="polite"><span className="note-processing-spinner"><span className="button-spinner"/></span><div><span className="note-kicker">AI NOTE</span><h2>Creating your note…</h2><p>Using the transcript around {noteStartSeconds === null ? 'this moment' : formatTimestamp(noteStartSeconds)}. Your note will appear here when it’s ready.</p></div></section>
           : noteDraft.trim() && !noteEditorOpen ? <article className="note-draft-card"><div className="note-draft-heading"><span className="note-item-time"><Play size={10} fill="currentColor"/>{noteStartSeconds === null ? 'Untimed draft' : formatTimestamp(noteStartSeconds)}</span><span className="note-draft-label">{noteError ? 'Not saved' : noteDraftSource === 'ai' ? 'AI draft' : 'Note draft'}</span></div><p className="note-draft-body" dir={containsArabic(noteDraft) ? 'rtl' : 'ltr'} lang={containsArabic(noteDraft) ? 'ar' : undefined}>{noteDraft}</p>{noteError && <p className="note-error" role="alert">{noteError}</p>}{noteCause?.message === noteError && <UpgradeNotice error={noteCause.cause}/>}<div className="note-draft-actions"><button type="button" className="note-secondary-action" onClick={() => setNoteEditorOpen(true)}>Edit</button>{noteError ? <button type="button" className="note-secondary-action" onClick={() => void saveNote()} disabled={!canUseVideo || noteSaveBusy}>{noteSaveBusy ? 'Saving…' : 'Retry save'}</button> : <span className="note-saved-state"><Check size={13}/>Saved automatically</span>}</div></article>
           : noteEditorOpen ? <section className="note-composer note-composer-compact">
              <div className="note-composer-heading"><div><span className="note-kicker">CAPTURE A MOMENT</span><h2>{editingNoteId ? 'Edit note' : 'New note'}</h2></div><div className="note-time-control"><span><Play size={11} fill="currentColor"/>{(noteTimePinned ? noteStartSeconds : (currentVideoSeconds ?? noteStartSeconds)) === null ? 'No time set' : formatTimestamp((noteTimePinned ? noteStartSeconds : (currentVideoSeconds ?? noteStartSeconds))!)}</span><button type="button" onClick={() => void captureVideoMoment(true)} title="Lock the current YouTube time for this note"><RotateCw size={13}/>Mark</button></div></div>
              <details className="note-instruction-disclosure"><summary><span><WandSparkles size={12}/>AI instruction</span><span>Optional<ChevronDown size={12}/></span></summary><textarea value={noteInstruction} onChange={(event) => setNoteInstruction(event.target.value)} placeholder="What should the note focus on?" rows={2}/></details>
              <div className="note-ai-row"><span>Draft from the nearby transcript</span><button type="button" className="note-ai-button" onClick={() => void draftAiNote()} disabled={!canUseVideo || (noteStartSeconds === null && currentVideoSeconds === null) || aiNoteBusy}>{aiNoteBusy ? <><span className="button-spinner"/>Drafting…</> : <><WandSparkles size={14}/>Draft with AI</>}</button></div>
              <label className="note-body-field"><span>Your note</span><textarea className="note-input" dir="auto" placeholder="Write your own note, or draft one with AI…" value={noteDraft} onChange={(event) => {
                const nextValue = event.target.value;
                if (!noteDraft.trim() && nextValue.trim() && !noteTimePinned && !editingNoteId && currentVideoSeconds !== null) {
                  setNoteStartSeconds(currentVideoSeconds);
                  setNoteTimePinned(true);
                }
                setNoteDraft(nextValue);
                setNoteDraftSource('manual');
                setNoteError('');
              }} rows={3}/></label>
              {noteError && <p className="note-error" role="alert">{noteError}</p>}{noteCause?.message === noteError && <UpgradeNotice error={noteCause.cause}/>}
              <div className="note-save-row"><span>{!canUseVideo ? 'Notes open once the transcript is ready.' : noteSaveBusy ? 'Saving note…' : noteError ? noteError : noteDraft.trim() ? 'Saves automatically when you pause.' : 'Your note will save automatically as you write.'}</span>{noteError && noteDraft.trim() && <button type="button" className="note-secondary-action" onClick={() => { noteSaveAttemptKey.current = ''; void saveNote(); }} disabled={!canUseVideo || noteSaveBusy}>Retry</button>}</div>
            </section> : null}
          <section className="notes-list">
            {notes.length ? [...notes].reverse().map((note, index) => <NoteCard key={note.id} note={note} index={index}
              moment={note.start_seconds == null ? null : { label: formatTimestamp(note.start_seconds), onJump: () => void jumpToNote(note) }}
              onEdit={() => editSavedNote(note)} onDelete={() => void deleteNote(note.id)}/>) : !noteDraft.trim() && !aiNoteBusy && !noteEditorOpen ? <StartState title={<>Keep the <mark>good parts</mark></>} action={<button type="button" className="primary-action" onClick={beginNewNote}><Plus size={13}/>New note</button>}>A note is pinned to the moment in the video you wrote it at.</StartState> : null}
          </section>
        </div>
       : <div className="chat-stage">
          {!chatMessages.length && <div className="chat-history-scroll"><div className="chat-start">
            <h2>Don’t just watch it.<br/>Question it.</h2>
            <ChatStarterList items={VIDEO_STARTERS}/>
          </div></div>}
          {!!chatMessages.length && <div className="chat-history chat-history-scroll" ref={chatHistoryRef}>{chatMessages.map((message, index) => <ChatMessageRow key={`${message.role}-${index}`} message={message} session={session} onTimestamp={(seconds) => void jumpToTimestamp(seconds)}/>)}{chatBusy && chatMessages[chatMessages.length - 1]?.role !== 'assistant' && <ChatThinkingRow />}</div>}
          {chatCause !== null && !!errorAction(chatCause) && <div className="chat-refusal"><UpgradeNotice error={chatCause}/></div>}
          <form className="chat-input" onSubmit={(event) => { event.preventDefault(); void sendChatMessage(); }}><span className="chat-input-icon"><Sparkles size={15}/></span><input aria-label="Ask about this video" dir="auto" placeholder="Ask a question about the video…" value={chatPrompt} onChange={(event)=>setChatPrompt(event.target.value)} disabled={!canUseVideo || chatBusy}/><button aria-label="Send message" disabled={!canUseVideo || !chatPrompt.trim() || chatBusy}><Send size={14}/></button></form>
        </div>}
    </section>
    <div ref={barSlot} hidden={activeTab !== 'Transcript' && activeTab !== 'Highlights'}/>
    <UpgradeDialog error={transcriptCause}/>
    <UpgradeDialog error={summaryCause}/>
    <UpgradeDialog error={chatCause}/>
    <UpgradeDialog error={noteCause?.cause}/>
    {/* The new language reaches this panel through `subscribeToPreferences`. */}
    <ModelBar apiBase={apiBase} userId={session.user.id} language={outputLanguage} languageSource="video" languageSample={languageSample}/>
    {exportRequest && exportData && <ExportDialog
      data={exportData}
      initialScope={exportRequest.scope}
      initialDestination={exportRequest.destination}
      initialName={exportRequest.name}
      apiBase={apiBase}
      contentId={contentId}
      userId={session.user.id}
      onClose={() => setExportRequest(null)}
      onExported={setExportNotice}
    />}
    {slidesSheet && page && currentVideoId && <SlidesSheet
      apiBase={apiBase}
      userId={session.user.id}
      source={{ kind: 'youtube', videoId: currentVideoId, contentId, url: page.url }}
      videoTitle={displayVideoTitle(page.title)}
      outputLanguage={outputLanguage}
      previewLanguage={containsArabic(page.title) ? 'ar' : 'en'}
      mode={slidesSheet.mode}
      theme={slidesSheet.theme}
      length={slidesSheet.length}
      onClose={() => setSlidesSheet(null)}
      onDecksChanged={setDecksCount}
      onSeek={(seconds) => void jumpToTimestamp(seconds)}
    />}
    {settingsOpen && <AccountSettings apiBase={apiBase} userId={session.user.id} initialOutputLanguage={outputLanguage} onClose={() => setSettingsOpen(false)} onOutputLanguageChange={() => {
      // The saved preference reaches this panel through `subscribeToPreferences`,
      // which reloads the summary for the new language.
      }}/>}
  </main>;
}
