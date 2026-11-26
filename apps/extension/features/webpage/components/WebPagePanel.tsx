import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { Download, FileText, Highlighter, MessageCircle, RefreshCw, Send, StickyNote, WandSparkles, Trash2, LockKeyhole, Settings2, ArrowRight, X, Quote, Sparkles, Check, Plus, ChevronDown } from 'lucide-react';
import type { Session } from '@supabase/supabase-js';
import { AccountSettings } from '../../auth/components/AccountSettings';
import { openSignIn } from '../../auth/services/web-app';
import { signInRequiredError, spendGuestUse } from '../../auth/guest/guest-limits';
import { draftGuestWebpageNote, streamGuestChat, streamGuestWebpageSummary } from '../../auth/guest/guest.api';
import { ChatMessageRow, ChatThinkingRow } from '../../chat/components/ChatMessage';
import { ChatStarterList, PAGE_STARTERS } from '../../chat/components/ChatStarters';
import { AskAnything } from '../../chat/components/AskAnything';
import * as chatApi from '../../chat/services/chat.api';
import type { ChatMessageItem } from '../../chat/types/chat.types';
import { cacheInBackground, patchContentUserData, readContentCache } from '../../content/cache/content-cache.client';
import { getWebpage, saveAndLoadWebpage, type WebpageContent } from '../../content/services/content.api';
import * as highlightsApi from '../../highlights/services/highlights.api';
import type { Highlight, TextAnchor } from '../../highlights/types/highlight.types';
import { isSameHighlightTarget } from '../../highlights/utils/highlight.utils';
import * as notesApi from '../../notes/services/notes.api';
import type { Note } from '../../notes/types/note.types';
import { NoteCard } from '../../notes/components/NoteCard';
import { SummaryResponseCard } from '../../summaries/components/SummaryResponse';
import { streamWebpageSummary } from '../../summaries/services/summary.api';
import { latestConversation } from '../../content/cache/content-cache.selectors';
import { SummaryLanguageNotice } from '../../summaries/components/SummaryLanguageNotice';
import { ExportDialog } from '../../exports/components/ExportDialog';
import type { ExportData } from '../../exports/services/export-plan';
import type { ExportResult } from '../../exports/services/export.service';
import type { ExportDestination, ExportScope } from '../../exports/services/markdown-export';
import { savePendingExport, takePendingExport } from '../../exports/services/pending-export.store';
import { showablePageSummary, cachedSelectionSummaries, cacheWebpageContent, isCachedPageCurrent, webpageContentHash, webpageIdentity, webpageResourceKey } from '../cache/webpage-cache';
import { mutateGuestPage, readGuestPage } from '../guest/guest-page.client';
import { importGuestPageData } from '../guest/guest-page.migration';
import { isLocalId, localId, type GuestPageMutation } from '../guest/guest-page.types';
import { extractActivePage, followPageSelection, hasSiteAccess, restorePageHighlights, SiteAccessError, TextCaptureError } from '../services/page-agent.client';
import { subscribeWebpageEvents } from '../services/webpage-events';
import { isPdfResponse } from '../../pdf/services/pdf-access';
import type { WebPage } from '../types/webpage.types';
import { SourceHeader } from '../../../shared/components/SourceHeader';
import { StartState } from '../../../shared/components/StartState';
import { errorMessage } from '../../../shared/utils/guards';
import { UpgradeNotice } from '../../models/components/UpgradeNotice';
import { UpgradeDialog } from '../../models/components/UpgradeDialog';
import { ModelChip } from '../../models/components/ModelChip';
import { containsArabic } from '../../../shared/utils/text';
import { canonicalUrl } from '../../../shared/utils/url';
import brandWordmark from '../../../../../assets/fullword_notix_withoutbackground.png';

type Tab = 'Highlights' | 'Summary' | 'Notes' | 'Chat';
type Anchor = TextAnchor;
type Message = ChatMessageItem;
type WebData = WebpageContent;

const TABS: Tab[] = ['Summary', 'Highlights', 'Notes', 'Chat'];
const ICON = { Highlights: Highlighter, Summary: FileText, Notes: StickyNote, Chat: MessageCircle };

export function WebPagePanel({ page, session, apiBase, outputLanguage, summaryType, onPdfDetected }: { page: Pick<WebPage, 'url' | 'title'>; session: Session | null; apiBase: string; outputLanguage: string; summaryType: string; onPdfDetected?: () => void }) {
  const [exportRequest, setExportRequest] = useState<{ scope: ExportScope; destination?: ExportDestination; name?: string } | null>(null);
  const [exportNotice, setExportNotice] = useState<ExportResult | null>(null);
  const [tab, setTab] = useState<Tab>('Summary');
  const [busy, setBusy] = useState(false);
  const [aiError, setAiError] = useState<unknown>(null);
  const [status, setStatus] = useState('');
  const [enabled, setEnabled] = useState(false);
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [textCaptureFailed, setTextCaptureFailed] = useState(false);
  const [data, setData] = useState<WebData | null>(null);
  const [summary, setSummary] = useState('');
  /** The output language the shown summary was written in ('auto' = the source's own). */
  const [summaryLanguage, setSummaryLanguage] = useState(outputLanguage);
  const [selectionSummaries, setSelectionSummaries] = useState<WebData['selection_summaries']>([]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [highlights, setHighlights] = useState<Highlight[]>([]);
  const [selectedText, setSelectedText] = useState('');
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const [chatPrompt, setChatPrompt] = useState('');
  const [messages, setMessages] = useState<Message[]>([]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [noteBody, setNoteBody] = useState('');
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [noteComposer, setNoteComposer] = useState(false);
  const [noteSource, setNoteSource] = useState('');
  const [noteInstruction, setNoteInstruction] = useState('');
  const [noteDraftBusy, setNoteDraftBusy] = useState(false);
  const [noteDraftError, setNoteDraftError] = useState('');
  const [summaryBusy, setSummaryBusy] = useState(false);
  const [summaryDraft, setSummaryDraft] = useState('');
  const [chatBusy, setChatBusy] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [deferredAction, setDeferredAction] = useState<{ action?: string; selectedText?: string; anchorData?: Anchor; color?: Highlight['color']; actionId?: string } | null>(null);
  const processedActionIds = useRef(new Set<string>());
  const savingHighlightsRef = useRef(new Set<string>());
  const webpageScrollRef = useRef<HTMLElement>(null);
  const summaryBottomRef = useRef<HTMLDivElement>(null);
  const scrollToSelectionRef = useRef(false);
  const chatBottomRef = useRef<HTMLDivElement>(null);
  const activeUrlRef = useRef<string>('');
  const activeUserRef = useRef<string | null>(null);
  const inFlightRef = useRef<Promise<void> | null>(null);
  const inFlightUserRef = useRef<string | null>(null);
  /** Locally extracted text and its hash: the cached copy and change detection use these. */
  const extractedRef = useRef<{ text: string; contentHash: string } | null>(null);
  const loadedConversationId = useRef<string | null>(null);

  const pageUrl = (() => { try { return canonicalUrl(page.url); } catch { return page.url; } })();
  const guestTarget = (current: WebData) => ({ pageId: current.page_id, url: current.url, title: current.title });

  useEffect(() => {
    if (tab === 'Summary' && scrollToSelectionRef.current) return;
    webpageScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  }, [tab]);

  useEffect(() => {
    if (tab !== 'Summary' || !scrollToSelectionRef.current) return;
    scrollToSelectionRef.current = false;
    const frame = requestAnimationFrame(() => {
      summaryBottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    });
    return () => cancelAnimationFrame(frame);
  }, [tab, selectionSummaries]);

  useEffect(() => {
    if (tab === 'Chat') {
      chatBottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, chatBusy, tab]);

  /** Shows a backend page response and mirrors it into the local cache. */
  // The last page the backend confirmed. Mutations patch this copy with what their own
  // response returned instead of re-downloading the whole page (text included) every time.
  const savedPageRef = useRef<WebpageContent | null>(null);

  function applySavedPage(saved: WebpageContent, options: { resetSummary?: boolean } = {}) {
    savedPageRef.current = saved;
    setData(saved);
    if (saved.summary?.text) {
      setSummary(saved.summary.text);
      if (saved.summary.output_language !== undefined) setSummaryLanguage(saved.summary.output_language ?? 'auto');
    } else if (options.resetSummary) setSummary('');
    setSelectionSummaries(saved.selection_summaries);
    setNotes(saved.notes);
    setHighlights(saved.highlights);
    const extracted = extractedRef.current;
    if (session && extracted) {
      cacheInBackground(cacheWebpageContent(session.user.id, saved, {
        summaryType, language: outputLanguage, contentHash: extracted.contentHash, extractedText: extracted.text,
      }), 'webpage');
    }
  }

  const activate = useCallback(async (force = false, skipPermissionCheck = false) => {
    const normalizedTarget = canonicalUrl(pageUrl);
    const targetUser = session?.user.id ?? null;
    if (!force && activeUrlRef.current === normalizedTarget && activeUserRef.current === targetUser && (targetUser ? data?.id : data?.page_id)) {
      return;
    }
    if (inFlightRef.current) {
      if (!force && inFlightUserRef.current === targetUser && activeUrlRef.current === normalizedTarget) {
        return inFlightRef.current;
      }
      await inFlightRef.current.catch(() => undefined);
    }

    const execute = async () => {
      let loadedFromCache = false;
      setBusy(true); setStatus('Requesting access to this site…'); setPermissionDenied(false); setTextCaptureFailed(false);
      try {
        const { tabId, page: extracted } = await extractActivePage(page.url, { skipPermissionCheck });
        setEnabled(true); setStatus('');
        const title = extracted.title || page.title;
        const [{ url: normalized, pageId }, contentHash] = await Promise.all([
          webpageIdentity(extracted.url || pageUrl),
          webpageContentHash(extracted.text),
        ]);
        activeUrlRef.current = normalized;
        activeUserRef.current = targetUser;
        extractedRef.current = { text: extracted.text, contentHash };

        if (!session) {
          const guestPage = await readGuestPage(pageId);
          const guestHighlights = guestPage?.highlights || [];
          const guestNotes = guestPage?.notes || [];
          setData({ id: '', page_id: pageId, url: normalized, title, extracted_text: extracted.text, text_sha256: '', summary: null, selection_summaries: [], notes: guestNotes, highlights: guestHighlights, conversations: [] });
          setHighlights(guestHighlights); setNotes(guestNotes);
          savedPageRef.current = null;
          setSummary(guestPage?.summary ?? ''); setSummaryLanguage(outputLanguage); setSelectionSummaries(guestPage?.selectionSummaries ?? []);
          setConversationId(null); setMessages([]);
          await restorePageHighlights(guestHighlights, tabId);
          setStatus(guestHighlights.length ? 'Highlights are saved in this extension on this device.' : 'Select text to highlight it. Sign in to sync webpage data to your account.');
          return;
        }

        // 1. Instant first paint from the local cache.
        const cache = await readContentCache(session.user.id, webpageResourceKey(pageId)).catch(() => null);
        const artifacts = cache?.artifacts?.value;
        const userData = cache?.userData?.value;
        const pageCurrent = isCachedPageCurrent(artifacts, contentHash);
        if (artifacts?.webpage || userData) {
          loadedFromCache = true;
          const cachedHighlights = userData?.highlights ?? [];
          const shown = showablePageSummary(artifacts, { summaryType, language: outputLanguage });
          const cachedSummary = shown?.text ?? '';
          if (shown) setSummaryLanguage(shown.language);
          const cachedSelections = cachedSelectionSummaries(artifacts, outputLanguage);
          setData({
            id: artifacts?.metadata.contentId || userData?.contentId || '', page_id: pageId, url: normalized,
            title: artifacts?.metadata.title || title, extracted_text: artifacts?.webpage?.text ?? extracted.text, text_sha256: '',
            summary: cachedSummary ? { id: '', text: cachedSummary } : null, selection_summaries: cachedSelections,
            notes: userData?.notes ?? [], highlights: cachedHighlights, conversations: userData?.conversations ?? [],
          });
          setSummary(cachedSummary); setSelectionSummaries(cachedSelections); setNotes(userData?.notes ?? []); setHighlights(cachedHighlights);
          const conversation = latestConversation(userData);
          if (conversation) { setConversationId(conversation.id); setMessages(conversation.messages); }
          await restorePageHighlights(cachedHighlights, tabId);
          setStatus(pageCurrent && !cache?.artifacts?.stale ? '' : 'Showing saved content while it refreshes…');
        }

        // 2. Revalidate with the backend, the source of truth. Page text is
        // re-uploaded only when it is new or has changed since it was cached.
        let saved = pageCurrent ? await getWebpage(apiBase, pageId) : null;
        if (!saved) saved = await saveAndLoadWebpage(apiBase, { url: normalized, title, extractedText: extracted.text });
        // Highlights and notes made on this page while signed out move into the account.
        const moved = await importGuestPageData(apiBase, saved.id, { pageId, url: normalized, title });
        if (moved.imported) saved = (await getWebpage(apiBase, pageId)) ?? saved;
        applySavedPage(saved);
        const latest = saved.conversations[0];
        if (latest) {
          setConversationId(latest.id);
          const recent = userData?.recentMessages[latest.id];
          if (recent?.length) setMessages(recent);
        } else { setConversationId(null); setMessages([]); }
        await restorePageHighlights(saved.highlights, tabId);
        setStatus('');
      } catch (error) {
        if (error instanceof SiteAccessError) setPermissionDenied(true);
        if (error instanceof TextCaptureError) {
          // A PDF served without a .pdf URL shows Chrome's viewer, which has no page text.
          if (onPdfDetected) void isPdfResponse(page.url).then((isPdf) => { if (isPdf) onPdfDetected(); });
          setTextCaptureFailed(true);
          setEnabled(true);
          setStatus('');
        } else if (!loadedFromCache) {
          setStatus(errorMessage(error, 'Could not read this webpage.'));
        } else {
          setStatus('');
        }
      }
      finally { setBusy(false); }
    };

    const task = execute();
    inFlightRef.current = task;
    inFlightUserRef.current = targetUser;
    try {
      await task;
    } finally {
      if (inFlightRef.current === task) {
        inFlightRef.current = null;
        inFlightUserRef.current = null;
      }
    }
  }, [page.url, page.title, pageUrl, session, apiBase, outputLanguage, summaryType, data?.id, data?.page_id]);

  const activateRef = useRef(activate);
  activateRef.current = activate;

  useEffect(() => {
    let cancelled = false;
    void hasSiteAccess(page.url).then((granted) => {
      if (granted && !cancelled) void activateRef.current(false, true);
    });
    return () => { cancelled = true; };
  }, [page.url, session?.user.id]);

  // Chat history is fetched lazily, when the Chat tab is opened.
  useEffect(() => {
    if (tab !== 'Chat' || !session || !conversationId || chatBusy || loadedConversationId.current === conversationId) return;
    const requestedId = conversationId;
    const pageId = data?.page_id;
    loadedConversationId.current = requestedId;
    void chatApi.getConversationMessages(apiBase, requestedId).then((history) => {
      if (loadedConversationId.current !== requestedId) return;
      setMessages(history);
      if (pageId) cacheInBackground(patchContentUserData(session.user.id, webpageResourceKey(pageId), [{ op: 'setMessages', conversationId: requestedId, messages: history }]), 'chat history');
    }).catch((error: unknown) => {
      if (loadedConversationId.current === requestedId) loadedConversationId.current = null;
      setStatus(errorMessage(error, 'Could not load this conversation.'));
    });
  }, [tab, conversationId, chatBusy, session?.user.id, apiBase, data?.page_id]);

  useEffect(() => {
    const applySelectionAction = (message: { url?: string; action?: string; selectedText?: string; anchorData?: Anchor; color?: Highlight['color']; actionId?: string }) => {
      if (message.actionId && processedActionIds.current.has(message.actionId)) return;
      if (typeof message.selectedText === 'string') {
        const readyForAction = session ? Boolean(data?.id) : Boolean(data?.page_id);
        if (!readyForAction) {
          if (message.action === 'summary' && textCaptureFailed) {
            if (message.actionId) processedActionIds.current.add(message.actionId);
            setSelectedText(message.selectedText); setAnchor(message.anchorData || null);
            void summarizeSelection(message.selectedText);
            return;
          }
          setDeferredAction(message);
          setSelectedText(message.selectedText);
          if (message.action === 'summary') setTab('Summary');
          if (message.action === 'note') setTab('Notes');
          if (message.action === 'chat') { setTab('Chat'); setChatPrompt('Explain this in detail'); }
          return;
        }
        if (message.actionId) processedActionIds.current.add(message.actionId);
        setSelectedText(message.selectedText); setAnchor(message.anchorData || null);
        if (message.action === 'summary') { void summarizeSelection(message.selectedText); }
        else if (message.action === 'note') { setNoteSource(message.selectedText); setNoteBody(''); setNoteComposer(true); setTab('Notes'); }
        else if (message.action === 'chat') { setChatPrompt(''); setTab('Chat'); }
        else if (message.action === 'highlight' && message.color) void saveHighlight(message.selectedText, message.color, message.anchorData || null);
      }
    };
    const sameOrigin = (url?: string) => { try { return Boolean(url) && new URL(url!).origin === new URL(pageUrl).origin; } catch { return false; } };
    return subscribeWebpageEvents(pageUrl, {
      onSelectionAction: applySelectionAction,
      onActivated: (url) => { if (sameOrigin(url)) void activate(false, true); },
      onPermissionDenied: (url) => { if (sameOrigin(url)) { setPermissionDenied(true); setStatus('Site access was not granted. Click the Noetix toolbar button to try again.'); } },
    });
  }, [data, session, anchor, selectedText, conversationId, pageUrl, textCaptureFailed]);

  // While a new note is open, the text selected on the page is its source passage.
  useEffect(() => {
    if (tab !== 'Notes' || !noteComposer || editingNoteId) return;
    return followPageSelection(pageUrl, setNoteSource);
  }, [tab, noteComposer, editingNoteId, pageUrl]);

  useEffect(() => { setNoteDraftError(''); }, [noteComposer]);

  function closeNoteComposer() {
    setNoteComposer(false);
    setEditingNoteId(null);
    setNoteBody('');
    setNoteSource('');
  }

  async function refreshPage(options: { resetSummary?: boolean } = {}) {
    if (!session || !data) return null;
    const saved = await getWebpage(apiBase, data.page_id);
    if (!saved) throw new Error('Could not refresh this page.');
    applySavedPage(saved, options);
    return saved;
  }

  /** Applies a change the backend already confirmed to the saved page, with no extra request.
   *  Falls back to a full reload only when there is no confirmed copy to patch yet. */
  async function updateSavedPage(change: (page: WebpageContent) => WebpageContent): Promise<WebpageContent | null> {
    const current = savedPageRef.current;
    if (!current || current.page_id !== data?.page_id) return refreshPage();
    const next = change(current);
    applySavedPage(next);
    return next;
  }

  /** The guest's one summary: the page text goes with the request and the result stays on this device. */
  async function runGuestSummary(selection?: string, force = false) {
    setAiError(null);
    if (force) { setAiError(signInRequiredError('Sign in to regenerate summaries; it’s free.')); return; }
    const text = extractedRef.current?.text || selection;
    if (!text?.trim()) { setTextCaptureFailed(true); return; }
    setSummaryBusy(true);
    if (selection) {
      scrollToSelectionRef.current = true;
      setSelectionSummaries((rows) => [...rows.filter((row) => row.selected_text !== selection), { id: `pending-${Date.now()}`, selected_text: selection, text: '' }]);
    } else setSummaryDraft('');
    try {
      const result = await streamGuestWebpageSummary(apiBase, { title: data?.title || page.title, url: pageUrl, text, selectionText: selection, summaryType }, (delta) => selection
        ? setSelectionSummaries((rows) => rows.map((row) => row.id.startsWith('pending-') && row.selected_text === selection ? { ...row, text: row.text + delta } : row))
        : setSummaryDraft((current) => current + delta));
      if (selection) setSelectionSummaries((rows) => rows.map((row) => row.id.startsWith('pending-') && row.selected_text === selection ? { ...row, id: `local-summary-${Date.now()}`, text: result } : row));
      else { setSummary(result); setSummaryLanguage(outputLanguage); setSummaryDraft(''); }
      if (data) await mutateGuestPage(guestTarget(data), { op: 'putSummary', selectedText: selection ?? null, text: result });
    } catch (error) {
      if (selection) setSelectionSummaries((rows) => rows.filter((row) => !(row.id.startsWith('pending-') && row.selected_text === selection)));
      setSummaryDraft(''); setStatus(errorMessage(error, 'Could not summarize this text.')); setAiError(error);
    } finally { setSummaryBusy(false); }
  }

  async function runSummary(selection?: string, force = false) {
    if (!session) return runGuestSummary(selection, force);
    let contentId = data?.id;
    if (!contentId) {
      if (!selection?.trim()) {
        setTextCaptureFailed(true);
        return;
      }
      setSummaryBusy(true); setAiError(null);
      try {
        const saved = await saveAndLoadWebpage(apiBase, { url: pageUrl, title: page.title || pageUrl, extractedText: selection });
        savedPageRef.current = saved;
        setData(saved);
        contentId = saved.id;
      } catch (error) {
        setSummaryBusy(false);
        setStatus(errorMessage(error, 'Could not summarize this text.'));
        setAiError(error);
        return;
      }
    }
    setSummaryBusy(true); setAiError(null);
    if (selection) {
      scrollToSelectionRef.current = true;
      setSelectionSummaries((rows) => [...rows.filter((row) => row.selected_text !== selection), { id: `pending-${Date.now()}`, selected_text: selection, text: '' }]);
    } else {
      setSummaryDraft('');
    }
    try {
      const result = await streamWebpageSummary(apiBase, { contentId, selectionText: selection, summaryType, forceRegenerate: force, userId: session?.user.id ?? null }, (delta) => selection
        ? setSelectionSummaries((rows) => rows.map((row) => row.id.startsWith('pending-') && row.selected_text === selection ? { ...row, text: row.text + delta } : row))
        : setSummaryDraft((current) => current + delta));
      const savedId = `saved-${Date.now()}`;
      if (selection) setSelectionSummaries((rows) => rows.map((row) => row.id.startsWith('pending-') && row.selected_text === selection ? { ...row, id: savedId, text: result } : row));
      else { setSummary(result); setSummaryLanguage(outputLanguage); setSummaryDraft(''); }
      setSummaryBusy(false);
      await updateSavedPage((page) => selection
        ? { ...page, selection_summaries: [...page.selection_summaries.filter((row) => row.selected_text !== selection), { id: savedId, selected_text: selection, text: result }] }
        : { ...page, summary: { id: page.summary?.id ?? savedId, text: result, output_language: outputLanguage === 'auto' ? null : outputLanguage } });
    } catch (error) {
      // A failed passage must not leave its placeholder card loading forever.
      if (selection) setSelectionSummaries((rows) => rows.filter((row) => !(row.id.startsWith('pending-') && row.selected_text === selection)));
      setSummaryDraft(''); setStatus(errorMessage(error, 'Could not summarize this text.')); setAiError(error);
    }
    finally { setSummaryBusy(false); }
  }
  const summarizeSelection = (selection: string) => { scrollToSelectionRef.current = true; setTab('Summary'); void runSummary(selection); };
  // Hides the card in this panel only; the backend keeps the saved selection summary.
  const removeSelectionSummary = (id: string) => { setSelectionSummaries((rows) => rows.filter((item) => item.id !== id)); };

  async function applyGuestChange(mutation: GuestPageMutation, notice?: string) {
    if (!data) return;
    const next = await mutateGuestPage(guestTarget(data), mutation);
    setHighlights(next.highlights);
    setNotes(next.notes);
    await restorePageHighlights(next.highlights);
    if (notice) setStatus(notice);
  }

  async function saveHighlight(text: string, color: Highlight['color'], anchorData: Anchor | null) {
    if (!data) { setStatus('Open this page in Noetix before saving a highlight.'); return; }
    const targetKey = `${text}\0${JSON.stringify(anchorData ?? null)}`;
    if (savingHighlightsRef.current.has(targetKey)) return;
    savingHighlightsRef.current.add(targetKey);
    try {
      const currentHighlights = savedPageRef.current?.highlights ?? highlights;
      const existingHighlight = currentHighlights.find((item) => isSameHighlightTarget(item, text, anchorData));
      if (existingHighlight?.color === color) { setStatus('This passage is already highlighted.'); return; }
      if (!session) {
        if (existingHighlight) await applyGuestChange({ op: 'setHighlightColor', highlightId: existingHighlight.id, color });
        else {
          try {
            await spendGuestUse('highlight', () => applyGuestChange({ op: 'addHighlight', highlight: { id: localId(), selected_text: text, color, anchor_data: anchorData } }, 'Highlight saved in this extension on this device.'));
          } catch (error) {
            // The page paints a highlight as soon as it is clicked: take a refused one off again.
            await restorePageHighlights(highlights);
            throw error;
          }
        }
        return;
      }
      if (!data.id) { setStatus('This page is still being saved. Try again in a moment.'); await restorePageHighlights(highlights); return; }
      // POST upserts by text + anchor, so it also persists color changes.
      const highlight = await highlightsApi.saveHighlight(apiBase, data.id, { selected_text: text, color, anchor_data: anchorData });
      const saved = await updateSavedPage((page) => {
        const matchIndex = page.highlights.findIndex((item) =>
          item.id === highlight.id || isSameHighlightTarget(item, highlight.selected_text, highlight.anchor_data));
        const nextHighlights = matchIndex >= 0
          ? page.highlights.map((item, idx) => (idx === matchIndex ? highlight : item))
            .filter((item, idx, list) => list.findIndex((candidate) =>
              candidate.id === item.id || isSameHighlightTarget(candidate, item.selected_text, item.anchor_data)) === idx)
          : [...page.highlights, highlight];
        return { ...page, highlights: nextHighlights };
      });
      if (saved) await restorePageHighlights(saved.highlights);
    } catch (error) { setStatus(errorMessage(error, 'Could not save highlight.')); setAiError(error); }
    finally { savingHighlightsRef.current.delete(targetKey); }
  }

  async function deleteHighlight(id: string) {
    try {
      if (!session || isLocalId(id)) {
        await applyGuestChange({ op: 'removeHighlight', highlightId: id }, 'Highlight removed.');
        return;
      }
      await highlightsApi.deleteHighlight(apiBase, id);
      const saved = await updateSavedPage((page) => ({ ...page, highlights: page.highlights.filter((item) => item.id !== id) }));
      if (saved) await restorePageHighlights(saved.highlights);
    } catch (error) { setStatus(errorMessage(error, 'Could not remove highlight.')); }
  }

  async function saveNote(bodyOverride?: string, sourceOverride?: string, savedContentId?: string, draftedByAi = false) {
    const source = sourceOverride !== undefined ? sourceOverride : noteSource;
    // A new note may be just its passage: the backend needs a body, so the passage is it.
    const body = (bodyOverride ?? noteBody).trim() || (editingNoteId ? '' : source.trim());
    if (!data || !body) return;
    const contentId = savedContentId || data.id;

    if (editingNoteId) {
      const noteId = editingNoteId;
      const isLocal = isLocalId(noteId);
      setEditingNoteId(null);
      setNoteComposer(false);
      setNoteBody('');
      setNoteSource('');

      if (!session || !data.id || isLocal) {
        try { await applyGuestChange({ op: 'updateNote', noteId, body }, 'Note updated.'); }
        catch (error) { setStatus(errorMessage(error, 'Could not update note.')); }
        return;
      }

      setBusy(true);
      try {
        const updated = await notesApi.updateNote(apiBase, noteId, body);
        await updateSavedPage((page) => ({ ...page, notes: page.notes.map((note) => (note.id === noteId ? { ...note, ...updated } : note)) }));
        setStatus('Note updated.');
      } catch (error) {
        setStatus(errorMessage(error, 'Could not update note.'));
      } finally {
        setBusy(false);
      }
      return;
    }

    if (!session || !contentId) {
      try {
        const add = () => applyGuestChange({ op: 'addNote', note: { id: localId(), body, source_text: source || null, created_at: new Date().toISOString() } }, 'Note saved.');
        if (session || draftedByAi) await add();
        else await spendGuestUse('note', add);
        setNoteBody('');
        setNoteSource('');
        setNoteComposer(false);
      } catch (error) { setStatus(errorMessage(error, 'Could not save note.')); setAiError(error); }
      return;
    }

    setBusy(true);
    try {
      const created = await notesApi.createNote(apiBase, contentId, { body, source_text: source || null });
      setNoteBody('');
      setNoteSource('');
      setNoteComposer(false);
      await updateSavedPage((page) => ({ ...page, notes: [...page.notes, { created_at: new Date().toISOString(), ...created }] }));
      setStatus('Note saved.');
    } catch (error) {
      setStatus(errorMessage(error, 'Could not save note.')); setAiError(error);
    } finally {
      setBusy(false);
    }
  }

  async function draftNoteWithAi() {
    setNoteDraftError('');
    if (!data) return;
    setNoteDraftBusy(true); setAiError(null);
    setStatus('Drafting note with AI…');
    try {
      if (!session) {
        const draft = await draftGuestWebpageNote(apiBase, { title: data.title || page.title, text: noteSource || extractedRef.current?.text || '', instruction: noteInstruction.trim() });
        await saveNote(draft.body, draft.source_text, undefined, true);
        setStatus('AI note drafted and saved on this device.');
        return;
      }
      let contentId = data.id;
      if (!contentId) {
        // The page is not in the account yet (just signed in, or its first save failed): save it now.
        const saved = await saveAndLoadWebpage(apiBase, { url: pageUrl, title: data.title || page.title || pageUrl, extractedText: extractedRef.current?.text || noteSource });
        applySavedPage(saved);
        contentId = saved.id;
      }
      const result = await notesApi.draftWebpageNote(apiBase, { contentId, selectedText: noteSource, instruction: noteInstruction.trim() });
      await saveNote(result.body, result.source_text, contentId);
      setStatus('AI note drafted and saved.');
    } catch (error) {
      const message = errorMessage(error, 'Could not draft this note.');
      setStatus(message);
      setNoteDraftError(message);
      setAiError(error);
    } finally {
      setNoteDraftBusy(false);
    }
  }

  async function deleteNote(noteId: string) {
    if (!data) return;
    if (!session || !data.id || isLocalId(noteId)) {
      try { await applyGuestChange({ op: 'removeNote', noteId }, 'Note deleted.'); }
      catch (error) { setStatus(errorMessage(error, 'Could not delete note.')); }
      return;
    }
    const previous = notes;
    setNotes(notes.filter((note) => note.id !== noteId));
    try {
      await notesApi.deleteNote(apiBase, noteId);
      await updateSavedPage((page) => ({ ...page, notes: page.notes.filter((note) => note.id !== noteId) }));
      setStatus('Note deleted.');
    } catch (error) {
      setNotes(previous); // The backend still has it; do not show it as deleted.
      setStatus(errorMessage(error, 'Could not delete note.'));
    }
  }

  async function sendChat(body = chatPrompt) {
    if (!data || (session && !data.id) || !body.trim() || chatBusy) return;
    const question = selectedText ? `Selected passage:\n> ${selectedText}\n\nQuestion: ${body.trim()}` : body.trim();
    const visibleQuestion = selectedText ? `“${selectedText}”\n\n${body.trim()}` : body.trim();
    setMessages((rows) => [...rows, { role: 'user', body: visibleQuestion }]); setChatPrompt(''); setChatBusy(true); setAiError(null);
    const appendDelta = (delta: string) => setMessages((rows) => rows[rows.length - 1]?.role === 'assistant'
      ? [...rows.slice(0, -1), { role: 'assistant', body: rows[rows.length - 1]!.body + delta }]
      : [...rows, { role: 'assistant', body: delta }]);
    if (!session) {
      // The question goes first so a long passage cannot push it past the guest message limit.
      const guestQuestion = selectedText ? `${body.trim()}\n\nAbout this passage:\n> ${selectedText.slice(0, 2_500)}` : body.trim();
      try {
        await streamGuestChat(apiBase, { body: guestQuestion, title: data.title || page.title, history: messages, pageText: extractedRef.current?.text || selectedText || data.title }, appendDelta);
      } catch (error) { setStatus(errorMessage(error, 'Chat is temporarily unavailable.')); setAiError(error); }
      finally { setChatBusy(false); setSelectedText(''); }
      return;
    }
    try {
      const { answer, conversationId: resolvedId } = await chatApi.sendChatMessage(apiBase, { contentId: data.id, conversationId, body: question, userId: session?.user.id ?? null }, (delta) =>
        setMessages((rows) => rows[rows.length - 1]?.role === 'assistant' ? [...rows.slice(0, -1), { role: 'assistant', body: rows[rows.length - 1]!.body + delta }] : [...rows, { role: 'assistant', body: delta }]));
      if (resolvedId) loadedConversationId.current = resolvedId;
      setConversationId(resolvedId);
      if (resolvedId) {
        cacheInBackground(patchContentUserData(session.user.id, webpageResourceKey(data.page_id), [{
          op: 'appendMessages', conversationId: resolvedId, title: question.slice(0, 120),
          messages: [{ role: 'user', body: question }, { role: 'assistant', body: answer }],
        }]), 'chat messages');
      }
      if (!answer) setStatus('The assistant returned an empty response.');
    } catch (error) { setStatus(errorMessage(error, 'Chat is temporarily unavailable.')); setAiError(error); }
    finally { setChatBusy(false); setSelectedText(''); }
  }

  useEffect(() => {
    const readyForAction = session ? Boolean(data?.id) : Boolean(data?.page_id);
    if (!readyForAction || !deferredAction || !deferredAction.selectedText) return;
    const action = deferredAction;
    const text = action.selectedText;
    if (!text) return;
    setDeferredAction(null);
    if (action.actionId && processedActionIds.current.has(action.actionId)) return;
    if (action.actionId) processedActionIds.current.add(action.actionId);
    setSelectedText(text); setAnchor(action.anchorData || null);
    if (action.action === 'summary') void summarizeSelection(text);
    else if (action.action === 'note') { setNoteSource(text); setNoteBody(''); setNoteComposer(true); setTab('Notes'); }
    else if (action.action === 'chat') { setChatPrompt(''); setTab('Chat'); }
    else if (action.action === 'highlight' && action.color) void saveHighlight(text, action.color, action.anchorData || null);
  }, [data?.id, data?.page_id, session, deferredAction]);

  /** Everything this page can export; lands in Noetix/Web Pages/<name>/. */
  const exportData: ExportData | null = data ? {
    source: 'webpage',
    url: data.url,
    title: data.title || page.title,
    summary,
    transcript: [],
    notes,
    highlights,
    selectionSummaries: selectionSummaries.filter((item) => !item.id.startsWith('pending-')),
  } : null;
  const exportUrl = data?.url;
  const openExport = (scope: ExportScope) => { setExportNotice(null); setExportRequest({ scope }); };

  // After sign-in, reopen the export the user started on this page while signed out.
  useEffect(() => {
    if (!session || !data?.id || !exportUrl) return;
    void takePendingExport(exportUrl).then((intent) => { if (intent) setExportRequest(intent); });
  }, [session?.user.id, data?.id, exportUrl]);

  const Icon = ICON[tab];
  // Signed in, chat needs the page saved in the account; a guest only needs it read.
  const canChat = session ? Boolean(data?.id) : Boolean(data?.page_id);
  return <main className="shell webpage-shell">
    <header className="topbar"><div className="brand-line"><span className="brand-wordmark"><img src={brandWordmark} alt="Noetix"/></span></div><div className="topbar-tools"><button className="icon-button" title="Export everything" aria-label="Export everything" disabled={!exportData} onClick={() => openExport('all')}><Download size={17}/></button><button className="icon-button" title={session ? 'Settings' : 'Sign in'} onClick={() => { if (session) setSettingsOpen(true); else void openSignIn(); }}><Settings2 size={17}/></button><button className="profile-button" title={session ? `Account: ${session.user.email || 'Noetix'}` : 'Sign in to save webpage data'} onClick={() => { if (session) setSettingsOpen(true); else void openSignIn(); }}>{session?.user.email?.[0]?.toUpperCase() || <LockKeyhole size={15}/>}</button></div></header>
    <SourceHeader origin={new URL(page.url).hostname.replace(/^www\./, '')} title={data?.title || page.title}>
      <p>{status || 'Select text on this page to highlight it, summarize it, take a note, or ask Noetix.'}</p><UpgradeNotice error={aiError} signedIn={Boolean(session)}/>{!enabled && busy && <span className="webpage-connect-state"><i className="button-spinner"/> Preparing this page…</span>}
    </SourceHeader>
    {enabled && <nav className="tabs webpage-tabs" aria-label="Webpage workspace">{TABS.map((item) => { const ItemIcon = ICON[item]; return <button key={item} className={tab === item ? 'tab active' : 'tab'} onClick={() => setTab(item)}><ItemIcon size={14}/>{item}</button>; })}</nav>}
    {exportNotice && <div className="export-notice" role="status">{exportNotice.message}{exportNotice.url && <a href={exportNotice.url} target="_blank" rel="noreferrer">Open page</a>}</div>}
    {permissionDenied && <div className="status-card"><span className="status-dot"/>Grant site access in Chrome’s extension settings, then try again.</div>}
    {enabled && <section ref={webpageScrollRef} className="content-view webpage-content">
      {tab === 'Summary' && <div className="webpage-workspace">
        {(summary || selectionSummaries.some((item) => item.text)) && !summaryBusy && (
          <div className="webpage-export-row">
            <button type="button" className="export-open-button" onClick={() => openExport('summary')}><Download size={13}/>Export</button>
          </div>
        )}
        {!(summary || summaryDraft) && !selectionSummaries.length && (
          textCaptureFailed ? (
            <StartState title={<>Point us to the <mark>text</mark></>} action={<button type="button" className="primary-action" onClick={() => void activate(true)} disabled={busy}><RefreshCw size={13}/>{busy ? 'Checking page…' : 'Try again'}</button>}>
              We couldn’t read this website automatically. Select the text you want on the page and press <strong>Summarize</strong>.
            </StartState>
          ) : (
            <StartState busy={summaryBusy} title={<>Get the <mark>point</mark> of this page</>} action={
              <button type="button" className="primary-action summary-empty-cta" onClick={() => void runSummary(undefined, false)} disabled={summaryBusy || (busy && !(session ? data?.id : data?.page_id))}>
                {summaryBusy ? <><span className="button-spinner"/>Summarizing…</> : <><WandSparkles size={14}/>Summarize page</>}
              </button>}>
              {session ? 'An overview and the takeaways, from this page’s own text.' : 'Your first summary is free. Sign in for more.'}
            </StartState>
          )
        )}

        {summary && !summaryBusy && <SummaryLanguageNotice summaryLanguage={summaryLanguage} language={outputLanguage} onSummarize={() => void runSummary(undefined, false)}/>}
        {(summary || summaryDraft) && (
          <SummaryResponseCard
            type="page"
            text={(summaryBusy && summaryDraft) || summary || summaryDraft}
            isStreaming={summaryBusy && !selectionSummaries.some((row) => row.id.startsWith('pending-'))}
            onRegenerate={() => void runSummary(undefined, true)}
          />
        )}

        {selectionSummaries.map((item) => (
          <SummaryResponseCard
            key={item.id}
            type="selection"
            selectedText={item.selected_text}
            text={item.text}
            isStreaming={item.id.startsWith('pending-') || (!item.text && summaryBusy)}
            onDelete={() => removeSelectionSummary(item.id)}
          />
        ))}
        {!summaryBusy && Boolean(summary || selectionSummaries.some((item) => item.text)) && <AskAnything language={outputLanguage} sample={summary || selectionSummaries.map((item) => item.text).join(' ')} onOpen={() => setTab('Chat')}/>}
        <div ref={summaryBottomRef} />
      </div>}
      {tab === 'Highlights' && <div className="webpage-workspace"><div className="summary-heading"><h2>Highlights <small>{highlights.length}</small></h2><button type="button" className="export-open-button" disabled={!highlights.length} onClick={() => openExport('highlights')}><Download size={13}/>Export</button></div>{highlights.length ? highlights.map((item, index) => <article className={`webpage-card highlight-card ${item.color}`} style={{ '--i': Math.min(index, 6) } as CSSProperties} key={item.id}><span className="webpage-highlight-quote" dir={containsArabic(item.selected_text) ? 'rtl' : 'ltr'}><mark>{item.selected_text}</mark></span><button title="Remove highlight" onClick={() => void deleteHighlight(item.id)}><Trash2 size={14}/></button></article>) : <StartState title={<>Mark what’s <mark>worth keeping</mark></>}>Select a passage on the page, press <strong>Highlight</strong> and pick a color.</StartState>}</div>}
      {tab === 'Notes' && (
        <div className="webpage-workspace webpage-notes-workspace">
          <div className="summary-heading">
            <h2>
              Notes {notes.length > 0 && <small>{notes.length}</small>}
            </h2>
            <div className="webpage-heading-actions">
            <button type="button" className="export-open-button" disabled={!notes.some((note) => note.body.trim())} onClick={() => openExport('notes')}><Download size={13}/>Export</button>
            {!noteComposer && (
              <button
                className="note-secondary-action"
                onClick={() => {
                  setEditingNoteId(null);
                  setNoteSource('');
                  setNoteBody('');
                  setNoteInstruction('');
                  setNoteComposer(true);
                }}
              >
                <Plus size={13} />
                <span>New note</span>
              </button>
            )}
            </div>
          </div>

          {noteComposer && (
            <section className="note-composer note-composer-compact">
              <div className="note-composer-heading">
                <div><h2>{editingNoteId ? 'Edit note' : 'New note'}</h2></div>
                <button type="button" className="note-icon-btn" onClick={closeNoteComposer} title="Close" aria-label="Close"><X size={13} /></button>
              </div>

              {noteSource && (
                <div className="note-source-quote-box">
                  <div className="note-source-quote-header">
                    <Quote size={10} className="quote-icon" />
                    <span>Selected passage</span>
                    {!editingNoteId && (
                      <button type="button" className="note-icon-btn note-source-remove" title="Remove passage" aria-label="Remove passage" onClick={() => setNoteSource('')}><X size={11} /></button>
                    )}
                  </div>
                  <p className="note-source-quote-text" dir="auto">“{noteSource}”</p>
                </div>
              )}

              {!editingNoteId && (
                <>
                  <details className="note-instruction-disclosure">
                    <summary><span><WandSparkles size={12} />AI instruction</span><span>Optional<ChevronDown size={12} /></span></summary>
                    <textarea value={noteInstruction} onChange={(event) => setNoteInstruction(event.target.value)} placeholder="What should the note focus on?" rows={2} maxLength={1000} />
                  </details>
                  <div className="note-ai-row">
                    <span>Draft from {noteSource ? 'the selected passage' : 'this page'}</span>
                    <button type="button" className="note-ai-button" onClick={() => void draftNoteWithAi()} disabled={noteDraftBusy}>
                      {noteDraftBusy ? <><span className="button-spinner" />Drafting…</> : <><WandSparkles size={14} />Draft with AI</>}
                    </button>
                  </div>
                </>
              )}

              <label className="note-body-field">
                <span>Your note</span>
                <textarea className="note-input" dir="auto" rows={3} value={noteBody} onChange={(event) => setNoteBody(event.target.value)} placeholder={editingNoteId ? 'Edit your note…' : 'Write your own note, or draft one with AI…'} autoFocus />
              </label>

              {noteDraftError && <p className="note-draft-error" role="alert">{noteDraftError}</p>}

              <div className="note-save-row">
                <span>{noteSource && !noteBody.trim() && !editingNoteId ? 'Save now to keep just the passage.' : 'Press save when you’re done.'}</span>
                <button type="button" className="primary-action" onClick={() => void saveNote()} disabled={!(noteBody.trim() || (!editingNoteId && noteSource.trim())) || busy}>
                  {busy ? <><span className="button-spinner" />Saving…</> : <><Check size={13} />{editingNoteId ? 'Update note' : 'Save note'}</>}
                </button>
              </div>
            </section>
          )}

          {notes.length > 0 ? (
            <div className="notes-list">
              {[...notes].reverse().map((note, index) => (
                <NoteCard
                  key={note.id}
                  note={note}
                  quote={note.source_text}
                  index={index}
                  onEdit={() => {
                    setEditingNoteId(note.id);
                    setNoteBody(note.body);
                    setNoteSource(note.source_text || '');
                    setNoteComposer(true);
                  }}
                  onDelete={() => void deleteNote(note.id)}
                />
              ))}
            </div>
          ) : (
            !noteComposer && (
              <StartState title={<>Write it in <mark>your words</mark></>} action={
                <button type="button" className="primary-action" onClick={() => { setEditingNoteId(null); setNoteSource(''); setNoteBody(''); setNoteInstruction(''); setNoteComposer(true); }}><Plus size={13}/><span>New note</span></button>}>
                Select text on the page first to attach it, or start with a blank note.
              </StartState>
            )
          )}
        </div>
      )}
      {tab === 'Chat' && <div className="webpage-workspace webpage-chat webpage-chat-workspace">
        <div className="chat-history-scroll">
          {!messages.length && <div className="chat-start">
            <h2>{selectedText ? 'Ask about your selection' : <>Don’t just read it.<br/>Question it.</>}</h2>
            {selectedText ? <blockquote dir="auto">{selectedText}</blockquote> : (
              <>
                <ChatStarterList items={PAGE_STARTERS} disabled={chatBusy || !canChat} onSelect={(prompt) => void sendChat(prompt)} />
                <p className="chat-start-tip">To ask about one passage, select it on the page and press <strong>Ask</strong>.</p>
              </>
            )}
          </div>}
          {messages.map((message, index) => (
            <ChatMessageRow
              key={`${index}-${message.role}`}
              message={message}
              session={session}
            />
          ))}
          {chatBusy && messages[messages.length - 1]?.role !== 'assistant' && (
            <ChatThinkingRow />
          )}
          <div ref={chatBottomRef} />
        </div>

        {selectedText && (
          <div className="chat-attached-context">
            <div className="chat-attached-label">
              <Quote size={10} />
              <span>CONTEXT</span>
            </div>
            <span className="chat-attached-text" title={selectedText}>“{selectedText}”</span>
            <button
              type="button"
              className="chat-attached-clear"
              title="Remove context"
              onClick={() => setSelectedText('')}
            >
              <X size={12} />
            </button>
          </div>
        )}

        {selectedText && (
          <button
            type="button"
            className="webpage-quick-prompt"
            onClick={() => void sendChat('Explain this in detail')}
            disabled={chatBusy || !canChat}
          >
            <span className="webpage-quick-prompt-icon"><WandSparkles size={14}/></span>
            <span><strong>Explain this in detail</strong><small>Ask Noetix about the selected passage</small></span>
            <ArrowRight size={14}/>
          </button>
        )}

        <form
          className="webpage-chat-form"
          onSubmit={(event) => {
            event.preventDefault();
            void sendChat();
          }}
        >
          <span className="chat-input-sparkle"><Sparkles size={14}/></span>
          <input
            aria-label="Ask about this webpage"
            placeholder={selectedText ? 'Ask about the selected passage…' : 'Ask a question about this page…'}
            value={chatPrompt}
            onChange={(event) => setChatPrompt(event.target.value)}
            disabled={chatBusy || !canChat}
          />
          <button
            type="submit"
            aria-label="Send message"
            disabled={chatBusy || !chatPrompt.trim()}
          >
            <Send size={13}/>
          </button>
        </form>
      </div>}
    </section>}
    <UpgradeDialog error={aiError}/>
    <ModelChip apiBase={apiBase} userId={session?.user.id}/>
    {exportRequest && exportData && <ExportDialog
      data={exportData}
      initialScope={exportRequest.scope}
      initialDestination={exportRequest.destination}
      initialName={exportRequest.name}
      apiBase={apiBase}
      contentId={data?.id || null}
      userId={session?.user.id ?? null}
      onClose={() => setExportRequest(null)}
      onExported={setExportNotice}
      onSignInRequired={(intent) => {
        void savePendingExport({ ...intent, url: exportData.url }).then(() => openSignIn());
        setExportRequest(null);
        setExportNotice({ message: 'Sign in in the Noetix tab. Your highlights and notes move to your account, and the export dialog reopens here.' });
      }}
    />}
    {settingsOpen && session && <AccountSettings apiBase={apiBase} userId={session.user.id} initialOutputLanguage={outputLanguage} onClose={() => setSettingsOpen(false)} onOutputLanguageChange={() => { if (data) void refreshPage({ resetSummary: true }).catch((error: unknown) => setStatus(errorMessage(error, 'Could not refresh this page.'))); }}/>}
  </main>;
}
