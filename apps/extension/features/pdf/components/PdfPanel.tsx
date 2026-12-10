import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, BookOpen, Check, Download, FileText, FileUp, FolderOpen, Highlighter, MessageCircle, Plus, RefreshCw, Send, Settings2, Sparkles, StickyNote, WandSparkles, Trash2, Quote, X } from 'lucide-react';
import type { Session } from '@supabase/supabase-js';
import { ColorFiltered } from '../../highlights/components/ColorFiltered';
import { AccountSettings } from '../../auth/components/AccountSettings';
import { UploadPdfButton } from '../../../shared/components/UploadPdfButton';
import { ChatMessageRow, ChatThinkingRow } from '../../chat/components/ChatMessage';
import { ChatStarterList, PAGE_STARTERS } from '../../chat/components/ChatStarters';
import { AskAnything } from '../../chat/components/AskAnything';
import * as chatApi from '../../chat/services/chat.api';
import type { ChatMessageItem } from '../../chat/types/chat.types';
import * as notesApi from '../../notes/services/notes.api';
import type { Note } from '../../notes/types/note.types';
import { NoteCard } from '../../notes/components/NoteCard';
import { NoteComposer } from '../../notes/components/NoteComposer';
import { ExportDialog } from '../../exports/components/ExportDialog';
import { useSlides } from '../../slides/components/useSlides';
import type { ExportData } from '../../exports/services/export-plan';
import type { ExportResult } from '../../exports/services/export.service';
import type { ExportScope } from '../../exports/services/markdown-export';
import { SummaryResponseCard } from '../../summaries/components/SummaryResponse';
import { streamWebpageSummary } from '../../summaries/services/summary.api';
import { followReaderSelection, openReaderHome, publishHighlights, READER_GOTO_MESSAGE, readerUrl } from '../reader/reader-bridge';
import { SummaryLanguageNotice } from '../../summaries/components/SummaryLanguageNotice';
import { UpgradeNotice } from '../../models/components/UpgradeNotice';
import { UpgradeDialog } from '../../models/components/UpgradeDialog';
import { ModelBar } from '../../models/components/ModelBar';
import { SourceHeader } from '../../../shared/components/SourceHeader';
import { StartState } from '../../../shared/components/StartState';
import { PageCitation, PageJumpContext } from '../../../shared/components/PageCitation';
import * as highlightsApi from '../../highlights/services/highlights.api';
import type { Highlight, HighlightColor, TextAnchor } from '../../highlights/types/highlight.types';
import { subscribeWebpageEvents } from '../../webpage/services/webpage-events';
import { containsArabic } from '../../../shared/utils/text';
import { PDF_OPEN_MESSAGE } from '../services/pdf-menu';
import { errorMessage } from '../../../shared/utils/guards';
import { getActiveTab, getActiveTabId } from '../../../shared/utils/tabs';
import { canonicalUrl, isUploadedPdfUrl, pdfFileName, readerSource } from '../../../shared/utils/url';
import brandWordmark from '../../../../../assets/fullword_notix_withoutbackground.png';
import { hasPdfAccess, PdfAccessError, requestPdfAccess } from '../services/pdf-access';
import type { ExtractedPdf } from '../services/pdf-extract';
import { cachedScans, mergeScans, readScans } from '../services/pdf-ocr';
import { getPdf, readScannedPage, savePdf, streamPdfSummary, type PdfContent } from '../services/pdf.api';
import { findPageOfText, hasEnoughText, isSmallPdf, MAX_SCANNED_PAGES, urlAtPage } from '../utils/pdf-text';

type Tab = 'Summary' | 'Highlights' | 'Notes' | 'Chat';
const TABS: Tab[] = ['Summary', 'Highlights', 'Notes', 'Chat'];
const ICON = { Summary: FileText, Highlights: Highlighter, Notes: StickyNote, Chat: MessageCircle };
const INDEX_POLL_MS = 3_000;

type Access = 'checking' | 'needed' | 'file-setting' | 'granted';

/**
 * The side panel for a PDF tab, on the web or opened from this computer.
 *
 * The panel reads the file itself with pdf.js (Chrome's PDF viewer exposes no page text).
 * A small PDF works exactly like a webpage. A large one is also indexed on the server, so
 * chat retrieves the passages a question needs, and answers cite pages that open the
 * viewer at that page. Chrome's viewer can't be touched, so selecting text and painting
 * highlights happen in the Noetix reader (`features/pdf/reader`); in Chrome's viewer a
 * passage can still be highlighted from the right-click menu.
 */
export function PdfPanel({ page, session, apiBase, outputLanguage, summaryType }: {
  page: { url: string; title: string };
  session: Session;
  apiBase: string;
  outputLanguage: string;
  summaryType: string;
}) {
  const [tab, setTab] = useState<Tab>('Summary');
  const [access, setAccess] = useState<Access>('checking');
  const [reading, setReading] = useState<{ done: number; total: number } | null>(null);
  const [status, setStatus] = useState('');
  const [aiError, setAiError] = useState<unknown>(null);
  const [local, setLocal] = useState<ExtractedPdf | null>(null);
  const [data, setData] = useState<PdfContent | null>(null);
  const [summary, setSummary] = useState('');
  const [summaryLanguage, setSummaryLanguage] = useState(outputLanguage);
  const [summaryDraft, setSummaryDraft] = useState('');
  const [summaryStage, setSummaryStage] = useState('');
  const [summaryBusy, setSummaryBusy] = useState(false);
  const [notes, setNotes] = useState<Note[]>([]);
  const [highlights, setHighlights] = useState<Highlight[]>([]);
  /** A highlight picked before the PDF finished loading; saved once it has. */
  const [pendingHighlight, setPendingHighlight] = useState<{ text: string; color: HighlightColor; anchor: TextAnchor | null } | null>(null);
  /** A passage selected in the reader to summarize, once the PDF is ready. */
  const [pendingSummary, setPendingSummary] = useState<string | null>(null);
  const [selectionSummaries, setSelectionSummaries] = useState<PdfContent['selection_summaries']>([]);
  /** A selected passage attached to the next question, or to the note being written. */
  const [selectedText, setSelectedText] = useState('');
  const [noteSource, setNoteSource] = useState('');
  const [inReader, setInReader] = useState(false);
  const [readerBannerDismissed, setReaderBannerDismissed] = useState(false);
  const [noteComposer, setNoteComposer] = useState(false);
  const [noteBody, setNoteBody] = useState('');
  const [noteInstruction, setNoteInstruction] = useState('');
  const [noteBusy, setNoteBusy] = useState(false);
  const [noteDrafting, setNoteDrafting] = useState(false);
  const [noteDraftError, setNoteDraftError] = useState('');
  const [exportScope, setExportScope] = useState<ExportScope | null>(null);
  const [exportNotice, setExportNotice] = useState<ExportResult | null>(null);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [chatPrompt, setChatPrompt] = useState('');
  const [chatBusy, setChatBusy] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const loadedConversationId = useRef<string | null>(null);
  const chatBottomRef = useRef<HTMLDivElement>(null);
  const loadingRef = useRef(false);
  /** Scanned pages still waiting to be read, and the progress while they are. */
  const [unread, setUnread] = useState<number[]>([]);
  const [scanning, setScanning] = useState<{ done: number; total: number } | null>(null);
  /** Changes when the panel leaves this PDF, which stops a scan in progress. */
  const scanRun = useRef(0);

  const isUploaded = isUploadedPdfUrl(page.url);
  const isFileUrl = page.url.startsWith('file:');
  const isLocalFile = isFileUrl || isUploaded;
  const viewerUrl = (() => { try { const url = new URL(page.url); url.hash = ''; return url.toString(); } catch { return page.url; } })();
  const title = data?.title || local?.title || page.title || pdfFileName(page.url);
  const pageCount = data?.page_count || local?.pages.length || 0;
  const small = data ? data.size_class === 'small' : local ? isSmallPdf(local.pages) : true;
  const ready = Boolean(local) && Boolean(data?.id);

  function applySaved(saved: PdfContent) {
    setData(saved);
    if (saved.summary?.text) {
      setSummary(saved.summary.text);
      setSummaryLanguage(saved.summary.output_language ?? 'auto');
    }
    setNotes(saved.notes);
    setHighlights(saved.highlights);
    setSelectionSummaries(saved.selection_summaries);
    const latest = saved.conversations[0];
    setConversationId(latest?.id ?? null);
    if (!latest) setMessages([]);
  }

  const save = (extracted: ExtractedPdf) => savePdf(apiBase, {
    url: isLocalFile ? null : viewerUrl,
    fileName: pdfFileName(page.url),
    title: extracted.title || page.title || pdfFileName(page.url),
    fileSha256: extracted.fileSha256,
    pages: extracted.pages,
    outline: extracted.outline,
  });

  async function scanPages() {
    if (!local || scanning) return;
    const run = scanRun.current;
    const wanted = local.scanned.slice(0, MAX_SCANNED_PAGES);
    setAiError(null); setStatus(''); setScanning({ done: wanted.length - unread.length, total: wanted.length });
    try {
      const { openScanRenderer } = await import('../services/pdf-extract');
      const renderer = await openScanRenderer(page.url);
      const { scans, error } = await readScans({
        sha: local.fileSha256,
        numbers: wanted,
        render: renderer.render,
        read: (image) => readScannedPage(apiBase, image),
        onProgress: (done, total) => { if (run === scanRun.current) setScanning({ done, total }); },
        cancelled: () => run !== scanRun.current,
      }).finally(renderer.close);
      if (run !== scanRun.current) return;
      const read = { ...local, pages: mergeScans(local.pages, scans) };
      setLocal(read);
      // What was read is saved even when a later page failed or the allowance ran out.
      if (hasEnoughText(read.pages)) applySaved(await save(read));
      setUnread(wanted.filter((number) => scans[number] === undefined));
      if (error) throw error;
      if (!hasEnoughText(read.pages)) setStatus('No text was found on these pages.');
    } catch (error) {
      if (run !== scanRun.current) return;
      setStatus(errorMessage(error, 'Could not read the scanned pages.')); setAiError(error);
    } finally {
      if (run === scanRun.current) setScanning(null);
    }
  }

  useEffect(() => () => { scanRun.current += 1; }, [page.url]);

  const load = useCallback(async () => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    setStatus(''); setAiError(null); setReading({ done: 0, total: 0 });
    try {
      // pdf.js is large: it loads only when a PDF is actually opened.
      const { extractPdf } = await import('../services/pdf-extract');
      const extracted = await extractPdf(page.url, (done, total) => setReading({ done, total }));
      const scans = await cachedScans(extracted.fileSha256);
      const wanted = extracted.scanned.slice(0, MAX_SCANNED_PAGES);
      const pages = mergeScans(extracted.pages, scans);
      const waiting = wanted.filter((number) => scans[number] === undefined);
      setLocal({ ...extracted, pages });
      setReading(null);
      setStatus('Saving to your library…');
      // Same bytes mean the same text, so a PDF already in the library is only sent again
      // when scanned pages have been read since.
      const existing = await getPdf(apiBase, extracted.fileSha256);
      const readSome = wanted.length > waiting.length;
      // Nothing to save yet: the file is a scan, and reading it is the user's choice.
      if (!existing && wanted.length && !hasEnoughText(pages)) { setUnread(waiting); setStatus(''); return; }
      const saved = existing && !readSome ? existing : await save({ ...extracted, pages });
      // A saved file with no text of its own was read before, possibly on another device.
      setUnread(existing && !hasEnoughText(extracted.pages) && !readSome ? [] : waiting);
      applySaved(saved);
      setStatus('');
    } catch (error) {
      setReading(null);
      if (error instanceof PdfAccessError) setAccess(error.kind === 'file' ? 'file-setting' : 'needed');
      setStatus(errorMessage(error, 'Could not read this PDF.'));
      setAiError(error);
    } finally {
      loadingRef.current = false;
    }
  }, [page.url, page.title, session.user.id, apiBase, isLocalFile, viewerUrl]);

  // Access first: site permission for a web PDF, file access for a local one.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      if (isFileUrl && !(await chrome.extension.isAllowedFileSchemeAccess())) {
        if (!cancelled) setAccess('file-setting');
        return;
      }
      const granted = await hasPdfAccess(page.url).catch(() => false);
      if (cancelled) return;
      setAccess(granted ? 'granted' : 'needed');
      if (granted) void load();
    })();
    return () => { cancelled = true; };
  }, [page.url, session.user.id]);

  // The toolbar button can grant access too; the background reports it.
  useEffect(() => {
    const onMessage = (message: { type?: string; url?: string }) => {
      if (message?.type !== 'NOETIX_PAGE_ACTIVATED' || !message.url) return;
      try { if (canonicalUrl(message.url) !== canonicalUrl(page.url)) return; } catch { return; }
      setAccess('granted');
      void load();
    };
    chrome.runtime.onMessage.addListener(onMessage);
    return () => chrome.runtime.onMessage.removeListener(onMessage);
  }, [page.url, load]);

  // While the server embeds a large PDF, check back until it is ready for deep Q&A.
  useEffect(() => {
    if (!data?.pdf_id || data.index_status !== 'indexing') return;
    const pdfId = data.pdf_id;
    const timer = setInterval(() => {
      void getPdf(apiBase, pdfId).then((fresh) => {
        if (fresh) setData((current) => (current && current.pdf_id === pdfId ? { ...current, index_status: fresh.index_status } : current));
      }).catch(() => undefined);
    }, INDEX_POLL_MS);
    return () => clearInterval(timer);
  }, [session.user.id, data?.pdf_id, data?.index_status, apiBase]);

  useEffect(() => {
    if (tab !== 'Chat' || !conversationId || chatBusy || loadedConversationId.current === conversationId) return;
    const requestedId = conversationId;
    loadedConversationId.current = requestedId;
    void chatApi.getConversationMessages(apiBase, requestedId).then((history) => {
      if (loadedConversationId.current === requestedId) setMessages(history);
    }).catch((error: unknown) => {
      if (loadedConversationId.current === requestedId) loadedConversationId.current = null;
      setStatus(errorMessage(error, 'Could not load this conversation.'));
    });
  }, [tab, conversationId, chatBusy, session.user.id, apiBase]);

  useEffect(() => {
    if (tab === 'Chat') chatBottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, chatBusy, tab]);

  // Picks from the right-click menu arrive through the same relay as webpage selections.
  useEffect(() => {
    void chrome.runtime.sendMessage({ type: PDF_OPEN_MESSAGE, url: page.url }).catch(() => undefined);
    return subscribeWebpageEvents(page.url, {
      onSelectionAction: (action) => {
        const text = action.selectedText;
        if (!text) return;
        if (action.action === 'highlight' && action.color) {
          setPendingHighlight({ text, color: action.color, anchor: action.anchorData?.exact ? action.anchorData : null });
        } else if (action.action === 'summary') {
          setTab('Summary'); setPendingSummary(text);
        } else if (action.action === 'note') {
          setTab('Notes'); setEditingNoteId(null); setNoteBody(''); setNoteDraftError(''); setNoteSource(text); setNoteComposer(true);
        } else if (action.action === 'chat') {
          setTab('Chat'); setSelectedText(text); setChatPrompt('');
        }
      },
      onActivated: () => undefined,
      onPermissionDenied: () => undefined,
    });
  }, [page.url]);

  useEffect(() => {
    if (!pendingHighlight) return;
    if (!data?.id) return;
    setPendingHighlight(null);
    // POST upserts by text and anchor, so picking another color for the same passage recolors it.
    void highlightsApi.saveHighlight(apiBase, data.id, { selected_text: pendingHighlight.text, color: pendingHighlight.color, anchor_data: pendingHighlight.anchor })
      .then((saved) => setHighlights((rows) => (rows.some((row) => row.id === saved.id) ? rows.map((row) => (row.id === saved.id ? saved : row)) : [...rows, saved])))
      .catch((error: unknown) => { setStatus(errorMessage(error, 'Could not save highlight.')); setAiError(error); setHighlights((rows) => [...rows]); });
  }, [pendingHighlight, session.user.id, data?.id, apiBase]);

  // The reader draws whatever the panel has saved.
  useEffect(() => {
    if (data) void publishHighlights(page.url, highlights);
  }, [highlights, data?.id, page.url]);

  useEffect(() => {
    if (!pendingSummary || !local || !data?.id || summaryBusy) return;
    setPendingSummary(null);
    void summarizeSelection(pendingSummary);
  }, [pendingSummary, local, data?.id, summaryBusy, session.user.id]);

  async function summarizeSelection(selection: string) {
    if (!data) return;
    const pendingId = `pending-${Date.now()}`;
    setAiError(null); setSummaryBusy(true);
    setSelectionSummaries((rows) => [{ id: pendingId, selected_text: selection, text: '' }, ...rows.filter((row) => row.selected_text !== selection)]);
    const onDelta = (delta: string) => setSelectionSummaries((rows) => rows.map((row) => (row.id === pendingId ? { ...row, text: row.text + delta } : row)));
    try {
      const result = await streamWebpageSummary(apiBase, { contentId: data.id, selectionText: selection, summaryType, forceRegenerate: false, userId: session.user.id }, onDelta);
      setSelectionSummaries((rows) => rows.map((row) => (row.id === pendingId ? { ...row, id: `saved-${Date.now()}`, text: result } : row)));
    } catch (error) {
      setSelectionSummaries((rows) => rows.filter((row) => row.id !== pendingId));
      setStatus(errorMessage(error, 'Could not summarize this text.')); setAiError(error);
    } finally { setSummaryBusy(false); }
  }

  // While a new note is open, the text selected in the reader is its source passage.
  useEffect(() => {
    if (tab !== 'Notes' || !noteComposer || editingNoteId || !inReader) return;
    return followReaderSelection(page.url, setNoteSource);
  }, [tab, noteComposer, editingNoteId, inReader, page.url]);

  // Whether the tab is showing the Noetix reader or Chrome's viewer.
  useEffect(() => {
    const check = () => void getActiveTab().then((tab) => setInReader(Boolean(readerSource(tab?.url)))).catch(() => undefined);
    check();
    const onUpdated = (_id: number, change: { url?: string; status?: string }) => { if (change.url || change.status === 'complete') check(); };
    chrome.tabs.onUpdated.addListener(onUpdated);
    return () => chrome.tabs.onUpdated.removeListener(onUpdated);
  }, []);

  function openReader() {
    void getActiveTabId().then((tabId) => {
      if (tabId !== undefined) void chrome.tabs.update(tabId, { url: readerUrl(page.url) });
    });
  }

  async function deleteHighlight(id: string) {
    const previous = highlights;
    setHighlights(highlights.filter((item) => item.id !== id));
    try { await highlightsApi.deleteHighlight(apiBase, id); }
    catch (error) { setHighlights(previous); setStatus(errorMessage(error, 'Could not remove highlight.')); }
  }

  async function grantAccess() {
    const granted = await requestPdfAccess(page.url).catch(() => false);
    if (!granted) { setStatus('Access was not granted.'); return; }
    if (isFileUrl && !(await chrome.extension.isAllowedFileSchemeAccess())) { setAccess('file-setting'); return; }
    setAccess('granted');
    void load();
  }

  const jumpToPage = useCallback((pageNumber: number) => {
    void getActiveTab().then((tab) => {
      if (tab?.id === undefined) return;
      // The reader scrolls in place; Chrome's viewer is reopened at the page.
      if (readerSource(tab.url)) void chrome.runtime.sendMessage({ type: READER_GOTO_MESSAGE, src: page.url, page: pageNumber }).catch(() => undefined);
      else void chrome.tabs.update(tab.id, { url: urlAtPage(viewerUrl, pageNumber) });
    });
  }, [viewerUrl]);

  async function runSummary(force = false) {
    if (!local || !data) return;
    setAiError(null); setSummaryStage(''); setSummaryDraft('');
    setSummaryBusy(true);
    try {
      const onDelta = (delta: string) => { setSummaryStage(''); setSummaryDraft((current) => current + delta); };
      const result = await streamPdfSummary(apiBase, { contentId: data.id, summaryType, forceRegenerate: force, userId: session.user.id }, { onDelta, onStage: setSummaryStage });
      setSummary(result); setSummaryLanguage(outputLanguage);
      setData({ ...data, summary: { id: data.summary?.id ?? `saved-${Date.now()}`, text: result, output_language: outputLanguage === 'auto' ? null : outputLanguage } });
    } catch (error) {
      setStatus(errorMessage(error, 'Could not summarize this PDF.')); setAiError(error);
    } finally {
      setSummaryBusy(false); setSummaryDraft(''); setSummaryStage('');
    }
  }

  async function sendChat(body = chatPrompt) {
    const question = body.trim();
    if (!local || !question || chatBusy || !data?.id) return;
    const passage = selectedText;
    const sent = passage ? `Selected passage:\n> ${passage}\n\nQuestion: ${question}` : question;
    setMessages((rows) => [...rows, { role: 'user', body: passage ? `“${passage}”\n\n${question}` : question }]); setChatPrompt(''); setSelectedText(''); setChatBusy(true); setAiError(null);
    const appendDelta = (delta: string) => setMessages((rows) => rows[rows.length - 1]?.role === 'assistant'
      ? [...rows.slice(0, -1), { role: 'assistant', body: rows[rows.length - 1]!.body + delta }]
      : [...rows, { role: 'assistant', body: delta }]);
    try {
      const { conversationId: resolvedId } = await chatApi.sendChatMessage(apiBase, { contentId: data.id, conversationId, body: sent, userId: session.user.id }, appendDelta);
      if (resolvedId) loadedConversationId.current = resolvedId;
      setConversationId(resolvedId);
    } catch (error) {
      setStatus(errorMessage(error, 'Chat is temporarily unavailable.')); setAiError(error);
    } finally { setChatBusy(false); }
  }

  function closeNoteComposer() { setNoteComposer(false); setEditingNoteId(null); setNoteBody(''); setNoteInstruction(''); setNoteSource(''); setNoteDraftError(''); }

  function startNote() { closeNoteComposer(); setNoteComposer(true); }

  async function saveNote(bodyOverride?: string, sourceOverride?: string) {
    const source = sourceOverride ?? noteSource;
    // A new note may be just its passage: the backend needs a body, so the passage is it.
    const body = (bodyOverride ?? noteBody).trim() || (editingNoteId ? '' : source.trim());
    if (!data?.id || !body) return;
    setNoteBusy(true);
    try {
      if (editingNoteId) {
        const updated = await notesApi.updateNote(apiBase, editingNoteId, body);
        setNotes((rows) => rows.map((note) => (note.id === editingNoteId ? { ...note, ...updated } : note)));
      } else {
        const created = await notesApi.createNote(apiBase, data.id, { body, source_text: source || null });
        setNotes((rows) => [...rows, { created_at: new Date().toISOString(), ...created }]);
      }
      closeNoteComposer();
    } catch (error) { setStatus(errorMessage(error, 'Could not save note.')); setAiError(error); }
    finally { setNoteBusy(false); }
  }

  async function draftNote() {
    if (!data?.id) return;
    setNoteDraftError(''); setNoteDrafting(true); setAiError(null);
    try {
      const draft = await notesApi.draftWebpageNote(apiBase, { contentId: data.id, selectedText: noteSource, instruction: noteInstruction.trim() });
      // The passage that was drafted from stays with the note, even if the selection moved on.
      await saveNote(draft.body, noteSource);
    } catch (error) {
      setNoteDraftError(errorMessage(error, 'Could not draft this note.')); setAiError(error);
    } finally { setNoteDrafting(false); }
  }

  async function deleteNote(noteId: string) {
    const previous = notes;
    setNotes(notes.filter((note) => note.id !== noteId));
    try { await notesApi.deleteNote(apiBase, noteId); }
    catch (error) { setNotes(previous); setStatus(errorMessage(error, 'Could not delete note.')); }
  }

  /** Everything this PDF can export; lands in Noetix/PDFs/<name>/. */
  const exportData: ExportData | null = data ? {
    source: 'pdf', url: data.url, title, summary, transcript: [], notes, highlights,
    selectionSummaries: selectionSummaries.filter((item) => !item.id.startsWith('pending-')),
  } : null;
  const openExport = (scope: ExportScope) => { setExportNotice(null); setExportScope(scope); };
  const slides = useSlides({
    apiBase, userId: session.user.id, kind: 'pdf', outputLanguage, contentId: data?.id || null, url: page.url,
    title: title, previewLanguage: containsArabic(title) ? 'ar' : 'en',
  });

  const origin = isUploaded
    ? 'PDF · uploaded'
    : isFileUrl
    ? 'PDF · this computer'
    : (() => { try { return `PDF · ${new URL(page.url).hostname.replace(/^www\./, '')}`; } catch { return 'PDF'; } })();
  const indexStatus = data && data.size_class === 'large' ? data.index_status : null;
  const statusLine = status
    || (scanning ? `Reading scanned page ${Math.min(scanning.done + 1, scanning.total)} of ${scanning.total}…` : '')
    || (reading ? (reading.total ? `Reading page ${reading.done} of ${reading.total}…` : 'Opening the PDF…') : '')
    || (pageCount ? `${pageCount.toLocaleString()} ${pageCount === 1 ? 'page' : 'pages'}` : '');

  // What "Auto" writes in: the document's own text, or a summary written in it.
  const languageSample = useMemo(() => {
    const text = local?.pages.slice(0, 5).join(' ').trim();
    return (text || (summaryLanguage === 'auto' ? summary : '')).slice(0, 4000);
  }, [local, summary, summaryLanguage]);

  // A new output language (Settings or the language chip): show the saved summary for it, if any.
  const reloadForLanguage = () => {
    if (data) void getPdf(apiBase, data.pdf_id).then((fresh) => { if (fresh) { setSummary(fresh.summary?.text ?? ''); applySaved(fresh); } });
  };

  return <PageJumpContext.Provider value={jumpToPage}>
    <main className="shell webpage-shell pdf-shell">
      <header className="topbar"><div className="brand-line"><span className="brand-wordmark"><img src={brandWordmark} alt="Noetix"/></span></div><div className="topbar-tools"><UploadPdfButton onClick={() => void openReaderHome(true)}/>{slides.button}<button className="icon-button" title="Export everything" aria-label="Export everything" disabled={!exportData} onClick={() => openExport('all')}><Download size={17}/></button><button className="icon-button" title="Settings" onClick={() => setSettingsOpen(true)}><Settings2 size={17}/></button><button className="profile-button" title={`Account: ${session.user.email || 'Noetix'}`} onClick={() => setSettingsOpen(true)}>{session.user.email?.[0]?.toUpperCase() || 'N'}</button></div></header>
      <SourceHeader origin={origin} title={title}>
        <p>{statusLine}</p>
        {indexStatus === 'indexing' && <span className="pdf-index-pill indexing"><i className="button-spinner"/>Indexing for deep Q&amp;A…</span>}
        {indexStatus === 'ready' && <span className="pdf-index-pill ready"><Check size={11}/>Ready for deep Q&amp;A</span>}
        {indexStatus === 'failed' && <span className="pdf-index-pill failed">Search index unavailable; chat uses keyword search</span>}
        <UpgradeNotice error={aiError}/>
      </SourceHeader>

      {access === 'granted' && !inReader && !readerBannerDismissed && (
        <aside className="pdf-reader-banner" aria-label="Noetix Reader">
          <div className="pdf-reader-banner-head">
            <span className="pdf-reader-banner-icon" aria-hidden="true"><BookOpen size={14}/></span>
            <div className="pdf-reader-banner-copy">
              <strong>Better experience in Noetix Reader</strong>
              <p>Highlight directly on the pages, attach passages to notes, and ask AI about any selection.</p>
            </div>
            <button type="button" className="pdf-reader-banner-dismiss" aria-label="Dismiss reader tip" title="Dismiss" onClick={() => setReaderBannerDismissed(true)}><X size={13}/></button>
          </div>
          <button type="button" className="pdf-reader-banner-cta" onClick={openReader}>
            <span>Open in Noetix Reader</span>
            <ArrowUpRight size={13}/>
          </button>
        </aside>
      )}

      {exportNotice && <div className="export-notice" role="status">{exportNotice.message}{exportNotice.url && <a href={exportNotice.url} target="_blank" rel="noreferrer">{exportNotice.linkLabel ?? 'Open page'}</a>}</div>}

      {access === 'needed' && <section className="content-view webpage-content"><StartState title={<>Let Noetix <mark>read</mark> this PDF</>} action={<button type="button" className="primary-action" onClick={() => void grantAccess()}><Check size={13}/>Allow access</button>}>
        Noetix reads the PDF’s text to summarize it and answer questions about it.
      </StartState></section>}

      {access === 'file-setting' && <section className="content-view webpage-content"><StartState
        title={<>Open <mark>local PDFs</mark></>}
        action={<>
          <button type="button" className="primary-action" onClick={() => void chrome.tabs.create({ url: `chrome://extensions/?id=${chrome.runtime.id}` })}><FolderOpen size={13}/>Open extension settings</button>
          <button type="button" className="pdf-reader-secondary-action" onClick={() => void openReaderHome(false)}><FileUp size={13}/>Upload directly instead</button>
        </>}
      >
        Chrome keeps files on this computer private by default. Turn on <strong>Allow access to file URLs</strong> for Noetix, or upload the PDF directly to Noetix Reader without changing any browser setting.
      </StartState></section>}

      {access === 'granted' && <>
        <nav className="tabs webpage-tabs" aria-label="PDF workspace">{TABS.map((item) => { const ItemIcon = ICON[item]; return <button key={item} className={tab === item ? 'tab active' : 'tab'} onClick={() => setTab(item)}><ItemIcon size={14}/>{item}</button>; })}</nav>
        <section className="content-view webpage-content">
          {tab === 'Summary' && <div className="webpage-workspace">
            {exportData && !summaryBusy && Boolean(summary || selectionSummaries.some((item) => item.text)) && <div className="webpage-export-row"><button type="button" className="export-open-button" onClick={() => openExport('summary')}><Download size={13}/>Export</button></div>}
            {!local && !reading && status && <StartState
              title={<>We couldn’t <mark>read</mark> this PDF</>}
              action={<>
                <button type="button" className="primary-action" onClick={() => void load()}><RefreshCw size={13}/>Try again</button>
                {isUploaded && <button type="button" className="pdf-reader-secondary-action" onClick={() => void openReaderHome(false)}><FileUp size={13}/>Upload PDF again</button>}
              </>}
            >{status}</StartState>}
            {local && unread.length > 0 && <StartState
              busy={Boolean(scanning)}
              title={<>This PDF has <mark>scanned</mark> pages</>}
              action={<button type="button" className="primary-action" onClick={() => void scanPages()} disabled={Boolean(scanning)}>
                {scanning ? <><span className="button-spinner"/>Reading {scanning.done} of {scanning.total}…</> : <><WandSparkles size={14}/>Read {unread.length} scanned {unread.length === 1 ? 'page' : 'pages'}</>}
              </button>}
            >
              {data ? 'Summaries and chat leave these pages out until they are read.' : 'Noetix needs to read them before it can summarize or answer.'}
              {local.scanned.length > MAX_SCANNED_PAGES && ` Only the first ${MAX_SCANNED_PAGES} scanned pages of a file are read.`}
              {' '}Each page counts toward your plan’s scanned pages. Page pictures are sent to our AI provider to be read.
            </StartState>}
            {local && !(summary || summaryDraft) && (data || !unread.length) && <StartState busy={summaryBusy} title={<>Get the <mark>point</mark> of this PDF</>} action={
              <button type="button" className="primary-action summary-empty-cta" onClick={() => void runSummary(false)} disabled={summaryBusy || !ready}>
                {summaryBusy ? <><span className="button-spinner"/>{summaryStage || 'Summarizing…'}</> : <><WandSparkles size={14}/>Summarize PDF</>}
              </button>}>
              {small ? 'An overview and the takeaways, from the document’s own text.' : 'Long documents are read section by section, with page references you can click.'}
            </StartState>}
            {summary && !summaryBusy && <SummaryLanguageNotice summaryLanguage={summaryLanguage} language={outputLanguage} onSummarize={() => void runSummary(false)}/>}
            {summaryBusy && summaryStage && summary && <p className="summary-language-stage" role="status">{summaryStage}</p>}
            {(summary || summaryDraft) && <SummaryResponseCard type="page" text={(summaryBusy && summaryDraft) || summary || summaryDraft} isStreaming={summaryBusy && !selectionSummaries.some((row) => row.id.startsWith('pending-'))} onRegenerate={() => void runSummary(true)}/>}
            {selectionSummaries.map((item) => <SummaryResponseCard key={item.id} type="selection" selectedText={item.selected_text} text={item.text} isStreaming={item.id.startsWith('pending-')} onDelete={() => setSelectionSummaries((rows) => rows.filter((row) => row.id !== item.id))}/>)}
            {!summaryBusy && Boolean(summary) && <AskAnything language={outputLanguage} sample={summary} onOpen={() => setTab('Chat')}/>}
          </div>}

          {tab === 'Highlights' && <div className="webpage-workspace">
              {Boolean(local?.scanned.length) && <p className="pdf-highlight-hint">Scanned pages are pictures, so they can’t be highlighted yet.</p>}
              <div className="summary-heading"><h2>Highlights <small>{highlights.length}</small></h2><button type="button" className="export-open-button" disabled={!highlights.length} onClick={() => openExport('highlights')}><Download size={13}/>Export</button></div>
              {pendingHighlight && <p className="pdf-highlight-hint" role="status">Saving your highlight…</p>}
              {highlights.length ? <>
                <ColorFiltered highlights={highlights}>{(shown) => shown.map((item) => {
                  const pageNumber = local ? findPageOfText(local.pages, item.selected_text) : null;
                  return <article className={`webpage-card highlight-card ${item.color}`} key={item.id}>
                    <span className="webpage-highlight-quote" dir={containsArabic(item.selected_text) ? 'rtl' : 'ltr'}><mark>{item.selected_text}</mark></span>
                    {pageNumber !== null && <PageCitation label={`(p. ${pageNumber})`} page={pageNumber}/>}
                    <button title="Remove highlight" aria-label="Remove highlight" onClick={() => void deleteHighlight(item.id)}><Trash2 size={14}/></button>
                  </article>;
                })}</ColorFiltered>
                {!inReader && <div className="pdf-reader-inline">
                  <p>Open in <strong>Noetix Reader</strong> to see your highlights colored directly on the pages.</p>
                  <button type="button" className="pdf-reader-inline-btn" onClick={openReader}><BookOpen size={12}/>Open Reader</button>
                </div>}
              </> : !local?.scanned.length && <StartState
                title={<>Mark what’s <mark>worth keeping</mark></>}
                action={!inReader ? <button type="button" className="primary-action" onClick={openReader}><BookOpen size={13}/>Open in Noetix Reader</button> : undefined}
              >{inReader ? <>Select text on the page, press <strong>Highlight</strong> and pick a color.</> : <>Open this PDF in <strong>Noetix Reader</strong> to highlight directly on the page. In Chrome’s viewer, you can still right-click a selection and choose <strong>Noetix → Highlight</strong>.</>}</StartState>}
          </div>}

          {tab === 'Notes' && <div className="webpage-workspace webpage-notes-workspace">
              <div className="summary-heading"><h2>Notes {notes.length > 0 && <small>{notes.length}</small>}</h2>
                <div className="webpage-heading-actions">
                  <button type="button" className="export-open-button" disabled={!notes.some((note) => note.body.trim())} onClick={() => openExport('notes')}><Download size={13}/>Export</button>
                  {!noteComposer && <button type="button" className="note-secondary-action" onClick={startNote} disabled={!data?.id}><Plus size={13}/><span>New note</span></button>}
                </div>
              </div>
              {Boolean(local?.scanned.length) && <p className="pdf-highlight-hint">Text on scanned pages can’t be selected yet. You can still write notes.</p>}
              {noteComposer && <NoteComposer
                editing={Boolean(editingNoteId)}
                source={noteSource}
                onRemoveSource={() => setNoteSource('')}
                body={noteBody}
                onBodyChange={setNoteBody}
                instruction={noteInstruction}
                onInstructionChange={setNoteInstruction}
                sourceNoun="document"
                onDraft={() => void draftNote()}
                drafting={noteDrafting}
                draftError={noteDraftError}
                onSave={() => void saveNote()}
                saving={noteBusy}
                onClose={closeNoteComposer}
              />}
              {notes.length > 0 ? <>
                <div className="notes-list">{[...notes].reverse().map((note, index) => <NoteCard key={note.id} note={note} quote={note.source_text} index={index} onEdit={() => { setEditingNoteId(note.id); setNoteBody(note.body); setNoteSource(note.source_text || ''); setNoteDraftError(''); setNoteComposer(true); }} onDelete={() => void deleteNote(note.id)}/>)}</div>
                {!inReader && <div className="pdf-reader-inline">
                  <p>Open in <strong>Noetix Reader</strong> to select and attach PDF passages directly to your notes.</p>
                  <button type="button" className="pdf-reader-inline-btn" onClick={openReader}><BookOpen size={12}/>Open Reader</button>
                </div>}
              </>
                : !noteComposer && <StartState
                  title={<>Write it in <mark>your words</mark></>}
                  action={<>
                    <button type="button" className="primary-action" onClick={startNote} disabled={!data?.id}><Plus size={13}/><span>New note</span></button>
                    {!inReader && <button type="button" className="pdf-reader-secondary-action" onClick={openReader}><BookOpen size={13}/><span>Open in Noetix Reader</span></button>}
                  </>}
                >{local?.scanned.length ? 'Start with a blank note.' : inReader ? 'Select text on the page first to attach it, or start with a blank note.' : 'Open this PDF in Noetix Reader to select and attach passages directly, or start with a blank note.'}</StartState>}
          </div>}

          {tab === 'Chat' && <div className="webpage-workspace webpage-chat webpage-chat-workspace">
            <div className="chat-history-scroll">
              {!messages.length && <div className="chat-start">
                <h2>Don’t just read it.<br/>Question it.</h2>
                <ChatStarterList items={PAGE_STARTERS}/>
                <p className="chat-start-tip">Answers cite pages; click one to jump there.</p>
              </div>}
              {messages.map((message, index) => <ChatMessageRow key={`${index}-${message.role}`} message={message} session={session}/>)}
              {chatBusy && messages[messages.length - 1]?.role !== 'assistant' && <ChatThinkingRow/>}
              <div ref={chatBottomRef}/>
            </div>
            {selectedText && <div className="chat-attached-context"><div className="chat-attached-label"><Quote size={10}/><span>CONTEXT</span></div><span className="chat-attached-text" title={selectedText}>“{selectedText}”</span><button type="button" className="chat-attached-clear" title="Remove context" onClick={() => setSelectedText('')}><X size={12}/></button></div>}
            <form className="webpage-chat-form" onSubmit={(event) => { event.preventDefault(); void sendChat(); }}>
              <span className="chat-input-sparkle"><Sparkles size={14}/></span>
              <input aria-label="Ask about this PDF" placeholder="Ask a question about this PDF…" value={chatPrompt} onChange={(event) => setChatPrompt(event.target.value)} disabled={chatBusy || !ready}/>
              <button type="submit" aria-label="Send message" disabled={chatBusy || !chatPrompt.trim()}><Send size={13}/></button>
            </form>
          </div>}
        </section>
      </>}
      <UpgradeDialog error={aiError}/>
      {slides.sheet}
      {exportScope && exportData && <ExportDialog data={exportData} initialScope={exportScope} apiBase={apiBase} contentId={data?.id || null} userId={session.user.id} onClose={() => setExportScope(null)} onExported={setExportNotice}/>}
      <ModelBar apiBase={apiBase} userId={session.user.id} language={outputLanguage} languageSource="pdf" languageSample={languageSample} onLanguageChange={reloadForLanguage}/>
      {settingsOpen && <AccountSettings apiBase={apiBase} userId={session.user.id} initialOutputLanguage={outputLanguage} onClose={() => setSettingsOpen(false)} onOutputLanguageChange={reloadForLanguage}/>}
    </main>
  </PageJumpContext.Provider>;
}
