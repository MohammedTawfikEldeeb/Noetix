import { useEffect, useRef, useState } from 'react';
import { BookOpen, Sparkles, Search, Download, FileText, ListVideo, MessageCircle, StickyNote, RotateCw, Play, ChevronDown, RefreshCw, WandSparkles, Settings2, Send, Trash2, LockKeyhole, Check } from 'lucide-react';
import type { Session } from '@supabase/supabase-js';
import { AccountSettings } from '../../auth/components/AccountSettings';
import { configuredApiBase, ensureOriginPermission, getApiBase, hasOriginPermission } from '../../auth/services/auth.service';
import { openSignIn } from '../../auth/services/web-app';
import { signInRequiredError, spendGuestUse } from '../../auth/guest/guest-limits';
import { draftGuestVideoNote, streamGuestChat } from '../../auth/guest/guest.api';
import { isLocalId, localId } from '../../webpage/guest/guest-page.types';
import { ChatMessageRow, ChatThinkingRow } from '../../chat/components/ChatMessage';
import { ChatQuestionCards } from '../../chat/components/ChatQuestionCards';
import * as chatApi from '../../chat/services/chat.api';
import { readAskedQuestions, rememberAskedQuestion } from '../../chat/services/suggestion-store';
import type { ChatMessageItem, ChatQuestionSuggestion } from '../../chat/types/chat.types';
import { isValidSuggestionSet, normalizeSuggestedQuestion, toSuggestionSet } from '../../chat/utils/question-suggestions';
import { adoptGuestContentCache, cacheInBackground, patchContentArtifacts, patchContentUserData, readContentCache } from '../../content/cache/content-cache.client';
import { GUEST_CACHE_USER_ID } from '../../content/cache/content-cache.constants';
import { useActivePage } from '../../content/hooks/useActivePage';
import { getYoutubeContent, importGuestVideo, type PendingGuestResult } from '../../content/services/content.api';
import { ExportDialog } from '../../exports/components/ExportDialog';
import type { ExportData } from '../../exports/services/export-plan';
import type { ExportDestination, ExportScope } from '../../exports/services/markdown-export';
import { savePendingExport, takePendingExport } from '../../exports/services/pending-export.store';
import * as notesApi from '../../notes/services/notes.api';
import type { Note } from '../../notes/types/note.types';
import { getCachedPreferencesSync, loadPreferences, subscribeToPreferences } from '../../preferences/services/preferences.service';
import { SummaryResponseCard } from '../../summaries/components/SummaryResponse';
import { fetchQuestionSuggestions, streamVideoSummary } from '../../summaries/services/summary.api';
import { streamYoutubeTranscript } from '../../transcripts/services/transcript.api';
import type { Segment } from '../../transcripts/types/transcript.types';
import { transcriptContextAt } from '../../transcripts/utils/transcript.utils';
import { WebPagePanel } from '../../webpage/components/WebPagePanel';
import { cachedVideoSummary, cacheVideoSummary, cacheVideoTranscript, cacheYoutubeContent, videoResourceKey } from '../cache/video-cache';
import { latestConversation } from '../../content/cache/content-cache.selectors';
import { clearPendingGuestResult, guestResultVideoId, readGuestVideo, saveGuestNotes, saveGuestSummary, saveGuestVideo } from '../guest/guest-video.store';
import { normalizePanelAction, subscribePendingSources } from '../services/panel-actions';
import { readCurrentVideoTime, seekVideo } from '../services/youtube-player.client';
import type { PanelTab } from '../types/video.types';
import { PanelFooter } from '../../../shared/components/PanelFooter';
import { errorMessage } from '../../../shared/utils/guards';
import { isSignInRequired, billingErrorCode } from '../../../infrastructure/api/api-errors';
import { UpgradeNotice } from '../../models/components/UpgradeNotice';
import { UpgradeDialog } from '../../models/components/UpgradeDialog';
import { errorAction } from '../../models/utils/error-action';
import { ModelChip } from '../../models/components/ModelChip';
import { containsArabic, formatTimestamp } from '../../../shared/utils/text';
import { canonicalUrl, classifyPage, displayVideoTitle, youtubeVideoId } from '../../../shared/utils/url';
import brandWordmark from '../../../../../assets/fullword_notix_withoutbackground.png';
import videoPreview from '../../../../../assets/youtube-learning-thumbnail.png';

const GUEST_TRY_USED = 'You’ve used your free try. Sign in to keep using Noetix — it’s free.';

type SavedVideo = { summary: string | null; transcript: Segment[] };

/**
 * YouTube workspace (Summary, Transcript, Notes, Chat). Hands off to
 * `WebPagePanel` for ordinary webpages.
 *
 * This component owns UI state and orchestration only; data access lives in
 * feature services (API clients, cache client, player client, stores).
 */
export function VideoPanel({ session }: { session: Session | null }) {
  const [page, setPage] = useActivePage();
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
  const [notes, setNotes] = useState<Note[]>([]);
  const [noteDraft, setNoteDraft] = useState('');
  const [noteDraftSource, setNoteDraftSource] = useState<'ai' | 'manual'>('manual');
  const [noteEditorOpen, setNoteEditorOpen] = useState(true);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [noteInstruction, setNoteInstruction] = useState('');
  const [noteStartSeconds, setNoteStartSeconds] = useState<number | null>(null);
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
  const [chatQuestionSuggestions, setChatQuestionSuggestions] = useState<ChatQuestionSuggestion[]>([]);
  const [askedSuggestedQuestions, setAskedSuggestedQuestions] = useState<Set<string>>(() => new Set());
  const chatHistoryRef = useRef<HTMLDivElement>(null);
  const [questionSuggestionsLoading, setQuestionSuggestionsLoading] = useState(false);
  const [questionSuggestionsError, setQuestionSuggestionsError] = useState('');
  const [conversationId, setConversationId] = useState<string | null>(null);
  const askedQuestionKeys = new Set([
    ...askedSuggestedQuestions,
    ...chatMessages.filter((message) => message.role === 'user').map((message) => normalizeSuggestedQuestion(message.body)),
  ]);
  // A saved conversation means the user already chatted, even before its messages are loaded.
  const hasAskedInChat = askedSuggestedQuestions.size > 0 || conversationId !== null || chatMessages.some((message) => message.role === 'user');
  const visibleChatQuestionSuggestions = hasAskedInChat ? [] : chatQuestionSuggestions.filter((suggestion) => !askedQuestionKeys.has(normalizeSuggestedQuestion(suggestion.question)));
  const [chatBusy, setChatBusy] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const initialPreferences = session ? getCachedPreferencesSync(session.user.id) : null;
  const [outputLanguage, setOutputLanguage] = useState(initialPreferences?.language ?? 'auto');
  const [defaultSummaryType, setDefaultSummaryType] = useState(initialPreferences?.video_summary_type ?? 'detailed');
  const [outputLanguageReady, setOutputLanguageReady] = useState(!session || initialPreferences !== null);
  const [summary, setSummary] = useState('');
  const [summaryBusy, setSummaryBusy] = useState(false);
  const [summaryPreparing, setSummaryPreparing] = useState(false);
  const [summaryError, setSummaryError] = useState('');
  const [summaryCause, setSummaryCause] = useState<unknown>(null);
  const [cacheStale, setCacheStale] = useState(false);
  const [cacheHydratedKey, setCacheHydratedKey] = useState('');
  const [exportRequest, setExportRequest] = useState<{ scope: ExportScope; destination?: ExportDestination; name?: string } | null>(null);
  // Handed to the webpage panel: a page cannot use the video transcript style.
  const [webpageSummaryType, setWebpageSummaryType] = useState(initialPreferences?.webpage_summary_type ?? 'detailed');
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
  const languageRef = useRef(outputLanguage);
  const summaryTypeRef = useRef(defaultSummaryType);
  languageRef.current = outputLanguage;
  summaryTypeRef.current = defaultSummaryType;
  const summaryPreparingRef = useRef(false);
  const autoSummaryKey = useRef('');
  const refreshedVideoCacheKey = useRef('');
  const loadedConversationId = useRef<string | null>(null);
  // One GET /content/youtube per video while the panel shows it. Every caller (cache
  // revalidation, opening the summary, the guest import) shares the same promise, in flight
  // or settled; it is dropped when the page or account changes, or the request fails.
  const savedContentRequests = useRef(new Map<string, Promise<SavedVideo | null>>());
  const previousUserId = useRef<string | null>(session?.user.id ?? null);
  /** Cache scope: the account, or this device's guest scope while signed out. */
  const cacheOwner = session?.user.id ?? GUEST_CACHE_USER_ID;
  const summaryInFlight = useRef(false);
  const guestImportInFlight = useRef(false);
  const forceTranscriptRefresh = useRef(false);
  const adoptedGuestUserRef = useRef<string | null>(null);
  const cacheHydratedHasTranscript = useRef<string | null>(null);

  // Reset per-user UI state when the account changes. Local data cleanup on
  // sign-out is handled by `useAuthSession`.
  useEffect(() => {
    const currentUserId = session?.user.id ?? null;
    const previous = previousUserId.current;
    previousUserId.current = currentUserId;
    if (previous !== currentUserId && (previous || currentUserId)) {
      setTranscript([]); setTranscriptLoaded(false); transcriptLoadedVideoId.current = null;
      setSummary(''); setContentId(null); setNotes([]); setChatMessages([]); setConversationId(null);
      setCacheStale(false); setCacheHydratedKey('');
      refreshedVideoCacheKey.current = '';
      loadedConversationId.current = null;
      savedContentRequests.current.clear();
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
  }, [session?.user.id, apiBase]);

  // Preference changes from settings, another panel, or the web app all arrive
  // here once the backend has stored them; cached/auto-summary effects reload.
  useEffect(() => {
    if (!session) return;
    return subscribeToPreferences(session.user.id, (preferences) => {
      setWebpageSummaryType(preferences.webpage_summary_type);
      const changedLanguage = preferences.language !== languageRef.current;
      const changedSummaryType = preferences.video_summary_type !== summaryTypeRef.current;
      if (changedLanguage) setOutputLanguage(preferences.language);
      if (changedSummaryType) setDefaultSummaryType(preferences.video_summary_type);
      if (changedLanguage || changedSummaryType) {
        savedContentRequests.current.clear(); // the saved summary depends on both
        refreshedVideoCacheKey.current = '';
        setSummary('');
        setSummaryError('');
        setChatQuestionSuggestions([]);
        autoSummaryKey.current = '';
      }
    });
  }, [session?.user.id]);

  useEffect(() => {
    const history = chatHistoryRef.current;
    if (history) history.scrollTo({ top: history.scrollHeight, behavior: 'smooth' });
  }, [chatMessages, chatBusy]);

  useEffect(() => {
    void getApiBase().then(setApiBase);
    const unsubscribe = subscribePendingSources(async (pendingSource) => {
      const url = pendingSource.url;
      const action = normalizePanelAction(pendingSource.action);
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
      setPage(classifyPage(url, pendingSource.title ?? ''));
      if (pendingSource.autoProcess) setApiBase(await getApiBase());
    });
    void readGuestVideo().then(({ pending }) => {
      if (!pending) return;
      setPage(classifyPage(pending.source_url, pending.title));
      setTranscript(pending.transcript);
      transcriptLoadedVideoId.current = guestResultVideoId(pending) ?? null;
      setTranscriptLoaded(true);
      setSummary(pending.summary ?? '');
      setStatus('Your free video is ready. Sign in when you want to save or export it.');
    });
    return unsubscribe;
  }, []);

  // After sign-in, import the guest video into the user's library - exactly once.
  // Not cancelled on re-render: an interrupted import would still reach the backend,
  // and the guest copy is cleared only after it succeeds.
  useEffect(() => {
    if (!session || guestImportInFlight.current) return;
    guestImportInFlight.current = true;
    void (async () => {
      try {
        const { pending } = await readGuestVideo();
        if (!pending) return;
        setImportingGuest(true);
        const result = await importGuestVideo(apiBase, pending);
        for (const note of pending.notes ?? []) {
          await notesApi.createNote(apiBase, result.content_id, { body: note.body, start_seconds: note.start_seconds ?? null, source_text: note.source_text ?? null, instruction: note.instruction ?? null })
            .catch((error: unknown) => console.warn('[Noetix] Could not move a guest note into the account:', errorMessage(error, String(error))));
        }
        setPage(classifyPage(pending.source_url, pending.title));
        setTranscript(pending.transcript);
        transcriptLoadedVideoId.current = guestResultVideoId(pending) ?? null;
        setTranscriptLoaded(true);
        setSummary((current) => current || pending.summary || '');
        setContentId(result.content_id);
        await clearPendingGuestResult();
        setStatus('Your video is saved to your Noetix account.');
        const importedId = guestResultVideoId(pending);
        if (importedId) {
          savedContentRequests.current.delete(`${session.user.id}:${importedId}`); // it did not exist before the import
          void loadSavedContent(importedId, apiBase);
        }
      } catch (cause) {
        setStatus(errorMessage(cause, 'Could not save your guest video.'));
      } finally {
        guestImportInFlight.current = false;
        setImportingGuest(false);
      }
    })();
  }, [session?.user.id, apiBase]);

  useEffect(() => {
    if (session) return;
    const videoId = youtubeVideoId(page?.url);
    if (!videoId) return;
    let cancelled = false;
    // Runs after the reset for a new page has been queued, so the saved notes win.
    void readGuestVideo().then(({ pending }) => {
      if (!cancelled && pending && guestResultVideoId(pending) === videoId) setNotes(pending.notes ?? []);
    });
    return () => { cancelled = true; };
  }, [page?.url, session?.user.id]);

  useEffect(() => {
    if (!session || !contentId || importingGuest || page?.type !== 'youtube') return;
    void takePendingExport(page.url).then((intent) => { if (intent) setExportRequest(intent); });
  }, [session, contentId, importingGuest, page?.url, page?.type]);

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
    setChatMessages([]);
    setChatQuestionSuggestions([]);
    setAskedSuggestedQuestions(new Set());
    setQuestionSuggestionsError('');
    setQuestionSuggestionsLoading(false);
    setConversationId(null);
    loadedConversationId.current = null;
    questionSuggestionsRequestKey.current = '';
    savedContentRequests.current.clear();
    const videoId = youtubeVideoId(page.url);
    if (videoId) {
      void readAskedQuestions(session?.user.id ?? 'guest', videoId).then((asked) => {
        if (currentPageUrl.current !== page.url) return;
        setAskedSuggestedQuestions((current) => new Set([...current, ...asked]));
      }).catch(() => undefined);
    }
    if (pageAction) pendingPanelAction.current = null;
  }, [page?.url]);

  // Revalidate saved backend data immediately on video/account open, in parallel with
  // preferences and local cache hydration instead of waiting behind them.
  useEffect(() => {
    const videoId = youtubeVideoId(page?.url);
    const userId = session?.user.id;
    if (!videoId || !userId) return;
    const refreshKey = `${userId}:${videoId}`;
    if (refreshedVideoCacheKey.current === refreshKey) return;
    refreshedVideoCacheKey.current = refreshKey;
    void loadSavedContent(videoId, apiBase);
  }, [page?.url, session?.user.id, apiBase]);

  // Instant first paint from the local cache (account or guest scope); backend-owned
  // data is revalidated in parallel above. Content cached while signed out is moved into the account once.
  useEffect(() => {
    const videoId = youtubeVideoId(page?.url);
    if (!videoId || !outputLanguageReady) return;
    const userId = session?.user.id;
    const owner = cacheOwner;
    let cancelled = false;
    const hydratedKey = `${owner}:${videoId}:${outputLanguage}:${defaultSummaryType}`;
    void (async () => {
      try {
        if (userId && adoptedGuestUserRef.current !== userId) {
          adoptedGuestUserRef.current = userId;
          await adoptGuestContentCache(userId).catch((error: unknown) => console.warn('[Noetix] Could not move guest cache into the account:', errorMessage(error, String(error))));
        }
        const { artifacts, userData } = await readContentCache(owner, videoResourceKey(videoId));
        if (cancelled || currentPageUrl.current !== page?.url) return;
        const hasCachedTranscript = Boolean(artifacts?.value.transcript?.segments.length);
        cacheHydratedHasTranscript.current = hasCachedTranscript ? videoId : null;
        if (artifacts || userData) {
          const cached = artifacts?.value;
          setCacheStale(Boolean(artifacts?.stale));
          setContentId(cached?.metadata.contentId ?? userData?.value.contentId ?? null);
          const cachedTitle = cached?.metadata.title;
          if (cachedTitle) setPage((current) => current && current.url === page?.url ? { ...current, title: cachedTitle } : current);
          if (cached?.transcript?.segments.length) {
            setTranscript(cached.transcript.segments);
            transcriptLoadedVideoId.current = videoId;
            setTranscriptLoaded(true);
          }
          setSummary(cachedVideoSummary(cached, { summaryType: defaultSummaryType, language: outputLanguage }));
          if (userData) {
            setNotes(userData.value.notes);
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
  }, [page?.url, session?.user.id, outputLanguageReady, outputLanguage, defaultSummaryType]);

  useEffect(() => {
    if (!page?.url || page.type !== 'youtube' || summary || cacheHydratedKey !== `${cacheOwner}:${youtubeVideoId(page.url)}:${outputLanguage}:${defaultSummaryType}`) return;
    const key = `${apiBase}:${page.url}`;
    if (autoSummaryKey.current === key) return;
    autoSummaryKey.current = key;
    void openSummary(false);
  }, [page?.url, page?.type, apiBase, summary, cacheOwner, cacheHydratedKey, outputLanguage, defaultSummaryType]);

  useEffect(() => {
    if ((activeTab === 'Transcript' || activeTab === 'Chat' || activeTab === 'Notes') && page?.type === 'youtube' && !transcriptLoaded && !busy) {
      void loadTranscript(page.url, apiBase);
    }
  }, [activeTab, page?.url, page?.type, transcriptLoaded, busy, apiBase]);

  // Chat history is fetched lazily, when the Chat tab is opened.
  useEffect(() => {
    if (activeTab !== 'Chat' || !session || !conversationId || chatBusy || loadedConversationId.current === conversationId) return;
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
  }, [activeTab, conversationId, chatBusy, session?.user.id, apiBase, page?.url]);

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

  // Notes and chat need the video saved in the account; a guest only needs its transcript.
  const canUseVideo = session ? Boolean(contentId) : transcript.length > 0;

  useEffect(() => {
    if (!autoDraftNote.current || activeTab !== 'Notes' || !page?.url || !canUseVideo || !transcriptLoaded || noteStartSeconds === null) return;
    if (transcriptLoadedVideoId.current !== youtubeVideoId(page.url)) return;
    autoDraftNote.current = false;
    void draftAiNote(true);
  }, [activeTab, page?.url, canUseVideo, transcriptLoaded, noteStartSeconds, noteDraftTrigger]);

  useEffect(() => {
    if (activeTab !== 'Notes' || !canUseVideo || !noteEditorOpen || !noteDraft.trim() || noteDraftSource !== 'manual' || aiNoteBusy || noteSaveBusy) return;
    const pendingBody = noteDraft.trim();
    // Once a guest is told to sign in, autosave stops: it would reopen the prompt at every pause in typing.
    if (!session && isSignInRequired(noteCause?.cause)) return;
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

  // Suggested questions cost an LLM call, so they are only generated when the Chat tab is opened.
  useEffect(() => {
    if (activeTab !== 'Chat' || page?.type !== 'youtube' || !transcriptLoaded || !transcript.length || (session && !outputLanguageReady)) return;
    const videoId = youtubeVideoId(page.url);
    if (!videoId || transcriptLoadedVideoId.current !== videoId) return;
    const requestKey = `${videoId}:${apiBase}:${outputLanguage}`;
    if (questionSuggestionsRequestKey.current === requestKey) return;
    questionSuggestionsRequestKey.current = requestKey;
    setChatQuestionSuggestions([]);
    void loadChatQuestionSuggestions(page.url, page.title, apiBase, requestKey, outputLanguage);
  }, [activeTab, page?.url, page?.title, page?.type, apiBase, transcriptLoaded, transcript.length, outputLanguage, outputLanguageReady, session]);

  async function fetchSavedContent(videoId: string, base = apiBase): Promise<SavedVideo | null> {
    const userId = session?.user.id;
    if (!userId) return null;
    let saved;
    try {
      saved = await getYoutubeContent(base, videoId);
    } catch (error) {
      console.warn('[Noetix] Could not load the saved video:', errorMessage(error, String(error)));
      savedContentRequests.current.delete(`${userId}:${videoId}`);
      return null;
    }
    if (!saved) return null;
    setContentId(saved.id);
    if (saved.summary?.text) setSummary(saved.summary.text);
    const savedTranscript = saved.transcript?.segments ?? [];
    if (savedTranscript.length) {
      setTranscript(savedTranscript);
      transcriptLoadedVideoId.current = videoId;
      setTranscriptLoaded(true);
    }
    setNotes(saved.notes);
    const conversation = saved.conversations[0];
    if (conversation) setConversationId(conversation.id);
    cacheInBackground(cacheYoutubeContent(userId, videoId, saved, {
      summaryType: defaultSummaryType,
      language: outputLanguage,
      fallbackTitle: page?.title ?? 'YouTube video',
    }), 'saved video');
    setCacheStale(false);
    return { summary: saved.summary?.text ?? null, transcript: savedTranscript };
  }

  function loadSavedContent(videoId: string, base = apiBase): Promise<SavedVideo | null> {
    const userId = session?.user.id;
    if (!userId) return Promise.resolve(null);
    const key = `${userId}:${videoId}`;
    const pending = savedContentRequests.current.get(key);
    if (pending) return pending;
    const request = fetchSavedContent(videoId, base).catch((error: unknown) => {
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
      if (!session) {
        const { usedVideoId, pending } = await readGuestVideo();
        if (pending && guestResultVideoId(pending) === videoId) {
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
          setStatus(GUEST_TRY_USED);
          setTranscriptCause(signInRequiredError(GUEST_TRY_USED));
          return null;
        }
        setGuestLocked(false);
      }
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
      if (!(await hasOriginPermission(base))) {
        setApiPermissionRequired(true);
        setTranscriptLoaded(true);
        setStatus(`Allow Noetix to connect to ${new URL(base).host} to load this video.`);
        return null;
      }
      setApiPermissionRequired(false);
      const hadCachedTranscript = cachedSegments.length > 0;
      if (!hadCachedTranscript && !backgroundRefresh) { setTranscript([]); transcriptLoadedVideoId.current = null; setSummary(''); }
      setSummaryError(''); setBusy(true); if (!hadCachedTranscript) setStatus('Loading transcript…');
      setTranscriptCause(null); transcriptRefusal.current = '';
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
        if (!session) {
          const guestResult: PendingGuestResult = {
            source_url: url,
            title: result.title ?? page?.title ?? 'YouTube video',
            language: result.language,
            transcript: segments,
          };
          await saveGuestVideo(videoId, guestResult);
        }
        if (result.title) setPage((current) => current ? { ...current, title: result.title ?? current.title } : current);
        setStatus(`Transcript ready${result.language ? ` · ${result.language}` : ''}.`);
        return segments.length ? segments : null;
      } catch (error) {
        if (!session && isSignInRequired(error)) {
          // The server pins a guest to one video, whatever this browser's storage says.
          setGuestLocked(true);
          setTranscriptLoaded(true);
          setStatus(GUEST_TRY_USED);
          setTranscriptCause(error);
          return null;
        }
        if (billingErrorCode(error)) {
          transcriptRefusal.current = errorMessage(error, 'You’ve reached your transcript limit.');
          setTranscriptCause(error);
        }
        if (hadCachedTranscript) setCacheStale(true);
        setStatus(hadCachedTranscript ? 'Could not refresh this video; showing the saved copy.' : errorMessage(error, 'Could not load this transcript.'));
        setTranscriptLoaded(true);
        return null;
      } finally { setBusy(false); }
    })();
    transcriptLoadPromise.current = request;
    try { return await request; }
    finally { if (transcriptLoadPromise.current === request) transcriptLoadPromise.current = null; }
  }

  async function loadChatQuestionSuggestions(url: string, title: string, base: string, requestKey: string, language: string) {
    const videoId = youtubeVideoId(url);
    if (!videoId) return;
    setQuestionSuggestionsLoading(true);
    setQuestionSuggestionsError('');
    try {
      const cached = (await readContentCache(cacheOwner, videoResourceKey(videoId)).catch(() => null))?.artifacts?.value.suggestions[language];
      if (isValidSuggestionSet(cached)) {
        if (questionSuggestionsRequestKey.current === requestKey) setChatQuestionSuggestions(cached);
        return;
      }
      const suggestions = toSuggestionSet(await fetchQuestionSuggestions(base, { videoTitle: displayVideoTitle(title), sourceUrl: url, userId: session?.user.id ?? null }));
      if (!isValidSuggestionSet(suggestions)) throw new Error('The video assistant returned incomplete question suggestions.');
      if (questionSuggestionsRequestKey.current !== requestKey) return;
      setChatQuestionSuggestions(suggestions);
      cacheInBackground(patchContentArtifacts(cacheOwner, videoResourceKey(videoId), [{ op: 'setSuggestions', language, items: suggestions }]), 'question suggestions');
    } catch (error) {
      if (questionSuggestionsRequestKey.current === requestKey) {
        setQuestionSuggestionsError(errorMessage(error, 'Could not suggest questions for this video.'));
      }
    } finally {
      if (questionSuggestionsRequestKey.current === requestKey) setQuestionSuggestionsLoading(false);
    }
  }

  async function generateSummary(sourceTranscript = transcript, forceRegenerate = false) {
    if (!page || !sourceTranscript.length || summaryBusy || summaryInFlight.current) return;
    // Guests get one summary of their free video; regenerating needs an account (the API refuses it too).
    if (forceRegenerate && !session) { void openSignIn(); return; }
    summaryInFlight.current = true;
    setSummary(''); setSummaryError(''); setSummaryCause(null); setSummaryBusy(true);
    try {
      const generatedSummary = await streamVideoSummary(apiBase, {
        videoTitle: displayVideoTitle(page.title),
        sourceUrl: page.url,
        summaryType: defaultSummaryType,
        forceRegenerate,
        userId: session?.user.id ?? null,
      }, (delta) => setSummary((previous) => previous + delta));
      if (!generatedSummary) return;
      const videoId = youtubeVideoId(page.url);
      if (!session) await saveGuestSummary(generatedSummary);
      if (videoId) {
        cacheVideoSummary(cacheOwner, videoId, { summaryType: defaultSummaryType, language: outputLanguage, transcript: sourceTranscript, text: generatedSummary });
      }
    } catch (error) {
      if (!session && isSignInRequired(error)) setGuestLocked(true);
      setSummaryError(errorMessage(error, 'Could not generate the summary.'));
      setSummaryCause(error);
    } finally { summaryInFlight.current = false; setSummaryBusy(false); }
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
      let savedContent: SavedVideo | null = null;
      if (videoId && session) {
        savedContent = await loadSavedContent(videoId, apiBase);
        if (savedContent?.summary) setSummary(savedContent.summary);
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
      summaryPreparingRef.current = false;
      setSummaryPreparing(false);
    }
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
      setNoteError(errorMessage(error, 'Couldn’t read the YouTube player time.'));
    }
  }

  async function draftAiNote(queuedRequest = false) {
    if (!canUseVideo || (aiNoteBusy && !queuedRequest)) return;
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
      const instruction = noteInstruction.trim();
      const result = session && contentId
        ? await notesApi.draftVideoNote(apiBase, contentId, { startSeconds: seconds, instruction })
        : await draftGuestVideoNote(apiBase, { videoId: youtubeVideoId(page?.url) ?? '', startSeconds: seconds, instruction });
      if (noteDraftRequestKey.current !== requestKey) return;
      setNoteDraft(result.body);
      setNoteDraftSource('ai');
      setNoteEditorOpen(false);
      const sourceText = result.source_text ?? transcriptContextAt(seconds, transcript);
      setNoteTranscriptContext(sourceText);
      await saveNote(result.body, sourceText, true);
    } catch (error) {
      if (noteDraftRequestKey.current === requestKey) {
        setNoteEditorOpen(true);
        setNoteError(errorMessage(error, 'Could not draft this note.'));
        setNoteCause({ message: errorMessage(error, 'Could not draft this note.'), cause: error });
      }
    } finally { if (noteDraftRequestKey.current === requestKey) setAiNoteBusy(false); }
  }

  /** The guest's notes live with their video on this device. One of them may be written by hand. */
  async function saveNoteAsGuest(body: string, sourceText: string | null, draftedByAi: boolean): Promise<Note> {
    const videoId = youtubeVideoId(page?.url) ?? '';
    const existing = editingNoteId ? notes.find((note) => note.id === editingNoteId) : undefined;
    const note: Note = existing ? { ...existing, body } : {
      id: localId(), body, start_seconds: noteStartSeconds, source_text: sourceText,
      instruction: noteInstruction.trim() || null, created_at: new Date().toISOString(),
    };
    const store = async () => {
      await saveGuestNotes(videoId, existing ? notes.map((row) => (row.id === note.id ? note : row)) : [...notes, note]);
      return note;
    };
    return existing || draftedByAi ? store() : spendGuestUse('note', store);
  }

  async function saveNote(bodyOverride?: string, sourceTextOverride?: string, draftedByAi = false) {
    const body = (bodyOverride ?? noteDraft).trim();
    if (!canUseVideo || (session && !contentId) || !body || noteSaveBusy) {
      if (!canUseVideo) setNoteError('Load this video’s transcript before saving notes.');
      return;
    }
    setNoteSaveBusy(true);
    try {
      setNoteError('');
      const isUpdate = editingNoteId !== null;
      const saved = !session || !contentId
        ? await saveNoteAsGuest(body, (sourceTextOverride ?? noteTranscriptContext) || null, draftedByAi)
        : isUpdate
        ? await notesApi.updateNote(apiBase, editingNoteId, body)
        : await notesApi.createNote(apiBase, contentId, {
          body,
          start_seconds: noteStartSeconds,
          source_text: (sourceTextOverride ?? noteTranscriptContext) || null,
          instruction: noteInstruction.trim() || null,
        });
      setNotes((current) => isUpdate ? current.map((note) => note.id === saved.id ? saved : note) : [...current, saved]);
      const videoId = youtubeVideoId(page?.url);
      if (session && videoId) cacheInBackground(patchContentUserData(session.user.id, videoResourceKey(videoId), [{ op: 'upsertNote', note: saved }]), 'note');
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
    } catch (error) { setNoteError(errorMessage(error, 'Could not save note.')); setNoteCause({ message: errorMessage(error, 'Could not save note.'), cause: error }); }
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

  function editSavedNote(note: Note) {
    setEditingNoteId(note.id);
    setNoteDraft(note.body);
    setNoteDraftSource('manual');
    setNoteInstruction(note.instruction ?? '');
    setNoteStartSeconds(note.start_seconds ?? null);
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
      if (isLocalId(noteId)) await saveGuestNotes(youtubeVideoId(page?.url) ?? '', notes.filter((note) => note.id !== noteId));
      else await notesApi.deleteNote(apiBase, noteId);
      setNotes((current) => current.filter((note) => note.id !== noteId));
      const videoId = youtubeVideoId(page?.url);
      if (session && videoId) cacheInBackground(patchContentUserData(session.user.id, videoResourceKey(videoId), [{ op: 'removeNote', noteId }]), 'note removal');
    } catch (error) { setNoteError(errorMessage(error, 'Could not delete note.')); }
  }

  async function sendChatMessage(body = chatPrompt) {
    const text = body.trim();
    if (!canUseVideo || (session && !contentId) || !text || chatBusy) return;
    const normalizedText = normalizeSuggestedQuestion(text);
    if (chatQuestionSuggestions.some((suggestion) => normalizeSuggestedQuestion(suggestion.question) === normalizedText)) {
      setAskedSuggestedQuestions((current) => new Set(current).add(normalizedText));
      const videoId = youtubeVideoId(page?.url);
      if (videoId) void rememberAskedQuestion(session?.user.id ?? 'guest', videoId, normalizedText).catch(() => undefined);
    }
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
      const { answer, conversationId: resolvedConversationId } = session && contentId
        ? await chatApi.sendChatMessage(apiBase, { contentId, conversationId, body: text, userId: session.user.id }, appendDelta)
        : {
          answer: await streamGuestChat(apiBase, { body: text, title: page?.title ?? 'YouTube video', history: chatMessages, videoId: youtubeVideoId(page?.url) ?? '' }, appendDelta),
          conversationId: null,
        };
      if (resolvedConversationId) {
        // The visible messages are already current; skip the lazy history fetch.
        loadedConversationId.current = resolvedConversationId;
        setConversationId(resolvedConversationId);
      }
      setChatMessages((current) => current[current.length - 1]?.role === 'assistant'
        ? current
        : [...current, { role: 'assistant', body: 'I couldn’t get a reply just now. Please try again.' }]);
      const videoId = youtubeVideoId(page?.url);
      if (session && videoId && resolvedConversationId) {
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
    highlights: [],
    selectionSummaries: [],
  } : null;

  const shownTranscript = transcript.filter((segment) => segment.text.toLowerCase().includes(searchTerm.toLowerCase()));
  const currentVideoId = youtubeVideoId(page?.url);
  const thumbnailVariant = currentVideoId ? (thumbnailFallbacks[currentVideoId] ?? 0) : 2;
  const currentVideoThumbnail = currentVideoId && thumbnailVariant < 2
    ? `https://i.ytimg.com/vi/${currentVideoId}/${thumbnailVariant === 0 ? 'maxresdefault' : 'hqdefault'}.jpg`
    : videoPreview;
  const showStatusCard = cacheStale || apiPermissionRequired || status.startsWith('API:') || (activeTab === 'Transcript' && !busy && /failed|could not|unavailable|used|denied|error/i.test(status));
  const webpageKey = page?.type === 'webpage' ? (() => { try { return canonicalUrl(page.url); } catch { return page.url; } })() : '';
  if (page?.type === 'webpage') return <WebPagePanel key={webpageKey} page={page} session={session} apiBase={apiBase} outputLanguage={outputLanguage} summaryType={webpageSummaryType}/>;
  if (page?.type === 'unsupported') return <main className="shell webpage-shell"><header className="topbar"><strong>Noetix</strong></header><section className="webpage-heading"><span className="webpage-domain">PAGE ACCESS UNAVAILABLE</span><h1>This page can’t be opened in Noetix</h1><p>Noetix works on readable public webpages and YouTube. Browser settings pages, extension stores, and protected pages are restricted by Chrome.</p></section></main>;
  return <main className="shell">
    <header className="topbar"><div className="brand-line"><span className="brand-wordmark"><img src={brandWordmark} alt="Noetix"/></span><span className="topbar-context">{activeTab}</span></div><div className="topbar-tools"><button className="icon-button" title="Export everything" aria-label="Export everything" disabled={!exportData} onClick={() => openExport('all')}><Download size={17}/></button><button className="icon-button" title="API settings" onClick={() => setStatus(`API: ${apiBase}`)}><Settings2 size={17}/></button><button className="profile-button" title={session ? `Account: ${session.user.email || 'Noetix'}` : 'Sign in to save and export'} onClick={() => { if (session) { setSettingsOpen(true); return; } void openSignIn(); }}>{session ? (session.user.email?.[0]?.toUpperCase() || 'N') : <LockKeyhole size={16}/>}</button></div></header>
    <nav className="tabs" aria-label="Video sections">{(['Summary', 'Transcript', 'Notes', 'Chat'] as PanelTab[]).map((tab) => { const Icon = tab === 'Summary' ? FileText : tab === 'Transcript' ? ListVideo : tab === 'Notes' ? StickyNote : MessageCircle; return <button key={tab} className={activeTab === tab ? 'tab active' : 'tab'} onClick={() => { setIsScrolled(false); tab === 'Summary' ? void openSummary() : setActiveTab(tab); }}><Icon size={14}/>{tab}</button>; })}</nav>
    {activeTab === 'Summary' ? <section className={`video-card ${isScrolled ? 'is-collapsed' : ''}`}><div className="video-thumb"><img src={currentVideoThumbnail} alt={page ? `Thumbnail for ${displayVideoTitle(page.title)}` : 'YouTube video thumbnail'} onError={() => { if (currentVideoId) setThumbnailFallbacks((current) => { const failedCount = current[currentVideoId] ?? 0; return failedCount < 2 ? { ...current, [currentVideoId]: failedCount + 1 } : current; }); }}/><span className="video-source"><Play size={10} fill="currentColor"/> YouTube</span></div><div className="video-info"><h1>{page ? displayVideoTitle(page.title) : 'Open a YouTube video'}</h1><div className="video-meta"><span>{page ? (page.url.match(/^https?:\/\/([^/]+)/)?.[1]?.replace(/^www\./, '') ?? 'YouTube video') : 'YouTube video'}</span><span>•</span><span>{busy ? 'Processing video…' : page ? 'Ready to explore' : 'Open a video to get started'}</span></div></div></section> : activeTab === 'Chat' ? <section className="chat-video-context"><img src={currentVideoThumbnail} alt=""/><div><span>ABOUT THIS VIDEO</span><strong title={page ? displayVideoTitle(page.title) : 'Open a YouTube video'}>{page ? displayVideoTitle(page.title) : 'Open a YouTube video'}</strong></div><small>{transcript.length ? `${transcript.length} sections` : busy ? 'Getting ready' : 'YouTube'}</small></section> : <div className="video-context"><span className="sync-dot"/>{page ? displayVideoTitle(page.title) : 'Open a YouTube video'}<span className="context-status">{busy ? 'Processing…' : transcript.length ? `${transcript.length} transcript sections` : 'YouTube'}</span></div>}
    {exportNotice && <div className="export-notice" role="status">{exportNotice.message}{exportNotice.url && <a href={exportNotice.url} target="_blank" rel="noreferrer">Open page</a>}</div>}
    {activeTab === 'Transcript' && <>
      <div className="transcript-tools"><label className="search-box"><Search size={15}/><input aria-label="Search transcript" placeholder="Search transcript" value={searchTerm} onChange={(event) => setSearchTerm(event.target.value)}/>{searchTerm && <button onClick={() => setSearchTerm('')}>×</button>}</label><button type="button" className="export-open-button" disabled={!transcript.length} onClick={() => openExport('transcript')}><Download size={13}/>Export</button></div>
      <div className="chapter-row"><button onClick={() => setChapter(chapter === 'All chapters' ? 'Chapter 1' : 'All chapters')}>{chapter}<ChevronDown size={14}/></button><button className="tool-button" onClick={() => { forceTranscriptRefresh.current = true; setTranscript([]); setTranscriptLoaded(false); }} title="Reload transcript"><RotateCw size={14}/></button></div>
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
      {activeTab === 'Transcript' ? shownTranscript.length ? shownTranscript.map((segment, index) => <article className="segment" key={`${segment.start_seconds}-${index}`}><time><Play size={10} fill="currentColor"/>{new Date(segment.start_seconds * 1000).toISOString().slice(14, 19)}</time><p dir={containsArabic(segment.text) ? 'rtl' : 'ltr'}>{segment.text}</p></article>) : <div className="empty"><BookOpen size={24}/><h2>{transcriptLoaded ? 'Transcript unavailable' : 'Transcript will appear here'}</h2><p>{transcriptLoaded ? 'This video doesn’t have an accessible transcript yet.' : 'Your video is being prepared.'}</p></div>
       : activeTab === 'Summary' ? <div className="summary-live">
          <div className="summary-heading"><div><div className="eyebrow">VIDEO INSIGHTS</div><h2>Summary</h2></div></div>
          <p className="summary-intro">{defaultSummaryType === 'quick' ? 'A concise executive overview with the most useful takeaways.' : defaultSummaryType === 'transcript' ? 'A timestamp-by-timestamp walkthrough of the video.' : 'A detailed, transcript-grounded guide to the full video.'}</p>
          {summaryPreparing && !transcript.length ? <div className="summary-placeholder is-loading"><span className="button-spinner"/><strong>Preparing your video summary…</strong><span>We’re gathering the key ideas and organizing them for you.</span></div> : !transcript.length ? <div className="empty summary-empty"><BookOpen size={23}/><h2>Summary unavailable</h2><p>{summaryError || (guestLocked ? GUEST_TRY_USED : page?.type === 'youtube' ? 'We couldn’t create a summary for this video. Try again in a moment.' : 'Open a YouTube video to create a summary.')}</p>{guestLocked && !session && <button type="button" className="primary-action" onClick={() => void openSignIn()}><LockKeyhole size={13}/>Sign in free</button>}</div> : <>
            <div className="summary-actions"><div className="summary-action-buttons">{summary && <button type="button" className="export-open-button" disabled={summaryBusy || summaryPreparing} onClick={() => openExport('summary')}><Download size={13}/>Export</button>}{summary && !session ? <button className="primary-action" onClick={() => void openSignIn()} disabled={summaryBusy || summaryPreparing} title="Guests get one summary; sign in to regenerate it."><LockKeyhole size={13}/>Sign in to regenerate</button> : <button className="primary-action" onClick={() => void generateSummary(transcript, Boolean(summary))} disabled={summaryBusy || summaryPreparing}>{summaryBusy || summaryPreparing ? <><span className="button-spinner"/>{summaryPreparing ? 'Preparing…' : 'Generating…'}</> : summary ? <><RefreshCw size={13}/>Regenerate</> : <><WandSparkles size={14}/>Generate {defaultSummaryType === 'quick' ? 'concise' : defaultSummaryType === 'transcript' ? 'transcript breakdown' : 'detailed'} summary</>}</button>}</div></div>
            {summaryError && <div className="summary-error" role="alert"><strong>Couldn’t generate summary</strong><span>{summaryError}</span>{errorAction(summaryCause, Boolean(session)) ? <UpgradeNotice error={summaryCause} signedIn={Boolean(session)}/> : <small>Please try again in a moment.</small>}</div>}
            {summary ? <SummaryResponseCard type="video" text={summary} onTimestamp={(seconds) => void jumpToTimestamp(seconds)} onRegenerate={session ? () => void generateSummary(transcript, true) : undefined}/> : !summaryBusy && !summaryError ? <div className="summary-placeholder"><Sparkles size={20}/><strong>Your video summary will appear here</strong><span>The summary streams in as it is written.</span></div> : null}
            {summaryBusy && !summary && <div className="summary-placeholder is-loading"><span className="button-spinner"/><strong>Writing your summary…</strong><span>Turning the video’s key ideas into clear notes.</span></div>}
            {summaryBusy && summary && <div className="stream-indicator"><span className="pulse"/>Writing summary…</div>}
            {!!summary && (questionSuggestionsLoading || !!visibleChatQuestionSuggestions.length || !!questionSuggestionsError) && <section className="summary-questions"><div><span>BASED ON THIS VIDEO</span><h3>Questions to explore</h3></div>{visibleChatQuestionSuggestions.length ? <ChatQuestionCards suggestions={visibleChatQuestionSuggestions} disabled={!canUseVideo || chatBusy} className="summary-question-list" onSelect={(question) => { setActiveTab('Chat'); void sendChatMessage(question); }}/>: questionSuggestionsLoading || questionSuggestionsError ? <p className="question-suggestions-status">{questionSuggestionsLoading ? 'Finding questions from the video…' : questionSuggestionsError}</p> : null}</section>}
          </>}
       </div>
       : activeTab === 'Notes' ? <div className="notes-workspace">
          {aiNoteBusy ? <section className="note-processing-card" role="status" aria-live="polite"><span className="note-processing-spinner"><span className="button-spinner"/></span><div><span className="note-kicker">AI NOTE</span><h2>Creating your note…</h2><p>Using the transcript around {noteStartSeconds === null ? 'this moment' : formatTimestamp(noteStartSeconds)}. Your note will appear here when it’s ready.</p></div></section>
           : noteDraft.trim() && !noteEditorOpen ? <article className="note-draft-card"><div className="note-draft-heading"><span className="note-item-time"><Play size={10} fill="currentColor"/>{noteStartSeconds === null ? 'Untimed draft' : formatTimestamp(noteStartSeconds)}</span><span className="note-draft-label">{noteError ? 'Not saved' : noteDraftSource === 'ai' ? 'AI draft' : 'Note draft'}</span></div><p className="note-draft-body" dir={containsArabic(noteDraft) ? 'rtl' : 'ltr'} lang={containsArabic(noteDraft) ? 'ar' : undefined}>{noteDraft}</p>{noteError && <p className="note-error" role="alert">{noteError}</p>}{noteCause?.message === noteError && <UpgradeNotice error={noteCause.cause} signedIn={Boolean(session)}/>}<div className="note-draft-actions"><button type="button" className="note-secondary-action" onClick={() => setNoteEditorOpen(true)}>Edit</button>{noteError ? <button type="button" className="note-secondary-action" onClick={() => void saveNote()} disabled={!canUseVideo || noteSaveBusy}>{noteSaveBusy ? 'Saving…' : 'Retry save'}</button> : <span className="note-saved-state"><Check size={13}/>Saved automatically</span>}</div></article>
           : noteEditorOpen ? <section className="note-composer note-composer-compact">
              <div className="note-composer-heading"><div><span className="note-kicker">CAPTURE A MOMENT</span><h2>New note</h2></div><div className="note-time-control"><span><Play size={11} fill="currentColor"/>{currentVideoSeconds === null ? 'No time set' : formatTimestamp(currentVideoSeconds)}</span><button type="button" onClick={() => void captureVideoMoment()} title="Use the current YouTube time for this note"><RotateCw size={13}/>Mark</button></div></div>
              <details className="note-instruction-disclosure"><summary><span><WandSparkles size={12}/>AI instruction</span><span>Optional<ChevronDown size={12}/></span></summary><textarea value={noteInstruction} onChange={(event) => setNoteInstruction(event.target.value)} placeholder="What should the note focus on?" rows={2}/></details>
              <div className="note-ai-row"><span>Draft from the nearby transcript</span><button type="button" className="note-ai-button" onClick={() => void draftAiNote()} disabled={!canUseVideo || noteStartSeconds === null || aiNoteBusy}>{aiNoteBusy ? <><span className="button-spinner"/>Drafting…</> : <><WandSparkles size={14}/>Draft with AI</>}</button></div>
              <label className="note-body-field"><span>Your note</span><textarea className="note-input" dir="auto" placeholder="Write your own note, or draft one with AI…" value={noteDraft} onChange={(event) => { setNoteDraft(event.target.value); setNoteDraftSource('manual'); setNoteError(''); }} rows={3}/></label>
              {noteError && <p className="note-error" role="alert">{noteError}</p>}{noteCause?.message === noteError && <UpgradeNotice error={noteCause.cause} signedIn={Boolean(session)}/>}
              <div className="note-save-row"><span>{!canUseVideo ? 'Notes open once the transcript is ready.' : noteSaveBusy ? 'Saving note…' : noteError ? noteError : noteDraft.trim() ? 'Saves automatically when you pause.' : 'Your note will save automatically as you write.'}</span>{noteError && noteDraft.trim() && <button type="button" className="note-secondary-action" onClick={() => { noteSaveAttemptKey.current = ''; void saveNote(); }} disabled={!canUseVideo || noteSaveBusy}>Retry</button>}</div>
            </section> : null}
          <section className="notes-list"><div className="notes-list-heading"><h2>Notes</h2><span>{notes.length}</span><div className="notes-list-actions"><button className="notes-export-button" type="button" onClick={() => openExport('notes')} disabled={!notes.some((note) => note.body.trim())}><Download size={13}/>Export all</button>{!noteEditorOpen && <button className="notes-export-button" type="button" onClick={beginNewNote}><StickyNote size={13}/>New note</button>}</div></div>
            {notes.length ? [...notes].reverse().map((note) => <article className="note-card" key={note.id}><div className="note-card-heading"><button className="note-item-time" onClick={() => void jumpToNote(note)} disabled={note.start_seconds == null} title={note.start_seconds == null ? 'No timestamp saved' : `Jump to ${formatTimestamp(note.start_seconds)}`}><Play size={10} fill="currentColor"/>{note.start_seconds == null ? 'Untimed' : formatTimestamp(note.start_seconds)}</button><span className="note-saved-pill"><Check size={11}/>Saved</span></div><p className="note-card-body" dir={containsArabic(note.body) ? 'rtl' : 'ltr'} lang={containsArabic(note.body) ? 'ar' : undefined}>{note.body}</p><div className="note-card-actions"><button type="button" className="note-card-action" onClick={() => editSavedNote(note)}>Edit</button><button type="button" className="note-card-delete" aria-label="Delete note" onClick={() => void deleteNote(note.id)}><Trash2 size={13}/></button></div></article>) : !noteDraft.trim() && !aiNoteBusy && !noteEditorOpen ? <div className="notes-empty"><StickyNote size={19}/><strong>No saved notes yet</strong><span>Your completed notes will appear here.</span><button type="button" className="note-secondary-action" onClick={beginNewNote}>Create a note</button></div> : null}
          </section>
        </div>
       : <div className="chat-stage">
          {!chatMessages.length && <div className="chat-welcome"><div className="chat-welcome-head"><div className="chat-welcome-icon"><MessageCircle size={16}/></div><span className="chat-kicker">YOUR VIDEO COMPANION</span></div><h2>What would you like to explore?</h2><p>Ask about an idea, example, or moment from this video.</p>{visibleChatQuestionSuggestions.length ? <ChatQuestionCards suggestions={visibleChatQuestionSuggestions} disabled={!canUseVideo || chatBusy} onSelect={(question) => void sendChatMessage(question)}/> : <div className="chat-suggestions-empty">{questionSuggestionsLoading ? <span className="button-spinner"/> : <Sparkles size={14}/>}<span>{questionSuggestionsLoading ? 'Finding specific questions from the video…' : questionSuggestionsError || (askedSuggestedQuestions.size ? 'You’ve explored all the suggested questions.' : 'No question suggestions are available right now.')}</span></div>}</div>}
          {!!chatMessages.length && <div className="chat-history chat-history-scroll" ref={chatHistoryRef}>{chatMessages.map((message, index) => <ChatMessageRow key={`${message.role}-${index}`} message={message} session={session} onTimestamp={(seconds) => void jumpToTimestamp(seconds)}/>)}{chatBusy && chatMessages[chatMessages.length - 1]?.role !== 'assistant' && <ChatThinkingRow />}{!!visibleChatQuestionSuggestions.length && <section className="chat-followups"><span>QUESTIONS FROM THIS VIDEO</span><ChatQuestionCards suggestions={visibleChatQuestionSuggestions} disabled={!canUseVideo || chatBusy} className="chat-followup-cards" onSelect={(question) => void sendChatMessage(question)}/></section>}</div>}
          {chatCause !== null && !!errorAction(chatCause, Boolean(session)) && <div className="chat-refusal"><UpgradeNotice error={chatCause} signedIn={Boolean(session)}/></div>}
          <form className="chat-input" onSubmit={(event) => { event.preventDefault(); void sendChatMessage(); }}><span className="chat-input-icon"><Sparkles size={15}/></span><input aria-label="Ask about this video" dir="auto" placeholder="Ask a question about the video…" value={chatPrompt} onChange={(event)=>setChatPrompt(event.target.value)} disabled={!canUseVideo || chatBusy}/><button aria-label="Send message" disabled={!canUseVideo || !chatPrompt.trim() || chatBusy}><Send size={14}/></button></form>
        </div>}
    </section>
    <UpgradeDialog error={transcriptCause}/>
    <UpgradeDialog error={summaryCause}/>
    <UpgradeDialog error={chatCause}/>
    <UpgradeDialog error={noteCause?.cause}/>
    <ModelChip apiBase={apiBase} userId={session?.user.id}/>
    <PanelFooter/>
    {exportRequest && exportData && <ExportDialog
      data={exportData}
      initialScope={exportRequest.scope}
      initialDestination={exportRequest.destination}
      initialName={exportRequest.name}
      apiBase={apiBase}
      contentId={contentId}
      userId={session?.user.id ?? null}
      onClose={() => setExportRequest(null)}
      onExported={setExportNotice}
      onSignInRequired={(intent) => {
        void savePendingExport({ ...intent, url: exportData.url }).then(() => openSignIn({ destination: intent.destination, contentType: intent.scope }));
        setExportRequest(null);
        setExportNotice({ message: 'Sign in in the Noetix tab. Your video will be saved and the export dialog will reopen.' });
      }}
    />}
    {settingsOpen && session && <AccountSettings apiBase={apiBase} userId={session.user.id} initialOutputLanguage={outputLanguage} onClose={() => setSettingsOpen(false)} onOutputLanguageChange={() => {
      // The saved preference reaches this panel through `subscribeToPreferences`,
      // which reloads the summary for the new language.
      setChatQuestionSuggestions([]);
    }}/>}
  </main>;
}
