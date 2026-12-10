import { Suspense, lazy, useEffect, useRef, useState, type ChangeEvent, type FormEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Check,
  Cloud,
  Copy,
  Download,
  ExternalLink,
  FileUp,
  Loader2,
  PanelLeftOpen,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  Trash2,
  WandSparkles,
  X,
} from 'lucide-react';
import { isBillingError } from '../billing/billing-errors';
import { QuotaAlert, UpgradeModal } from '../billing/QuotaAlert';
import {
  buildExportDocuments,
  createHighlight,
  createNote,
  deleteHighlight,
  deleteLibraryItem,
  deleteNote,
  downloadCloudPdfBytes,
  downloadLibraryExport,
  draftWebpageNote,
  exportToNotion,
  formatSeconds,
  getConversation,
  getLibraryItem,
  savePdf,
  streamChatMessage,
  streamPdfSummary,
  streamSelectionSummary,
  syncPdfToCloud,
  updateNote,
  getBillingEntitlements,
} from './library.api';
import { exportToObsidian } from './obsidian-export';
import { CloudSyncNotice } from './CloudSyncNotice';
import { ModelPicker } from './ModelPicker';
import { writeModelChoice } from './model-choice';
import type {
  ChatMessage,
  LibraryItemDetail,
  LibraryItemSummary,
  LibraryNote,
  SourceType,
} from './library.types';
import { ColorFiltered } from './HighlightFilter';
import { highlightStart, highlightTranscript } from './video-highlights';
import { MarkdownView, containsArabic } from './markdown';
import { SummaryBrief } from './SummaryBrief';
import type { ReaderAction } from './pdf/WebPdfReader';
import { deleteWebPdf, readWebPdfBytes, saveWebPdf, saveWebPdfBytes } from './pdf/web-pdf.store';
import brandMark from '../../../../assets/n_icon_withoutbackground.png';
import { listDecks, type SavedDeck } from './slides/decks.api';

const LazyWebPdfReader = lazy(() =>
  import('./pdf/WebPdfReader').then((module) => ({ default: module.WebPdfReader })),
);

const LazyDeckShelf = lazy(() => import('./slides/DeckShelf'));

type DetailTab = 'Summary' | 'Highlights' | 'Transcript' | 'Notes' | 'Chat' | 'Slides';

function isHttpUrl(url: string): boolean {
  return url.startsWith('http://') || url.startsWith('https://');
}

function sourceLabel(type: SourceType): string {
  if (type === 'youtube') return 'YouTube';
  if (type === 'pdf') return 'PDF';
  return 'Webpage';
}

function formatOrigin(detail: LibraryItemDetail): string {
  if (detail.source_type === 'pdf') {
    const pages = detail.page_count ? `${detail.page_count.toLocaleString()} ${detail.page_count === 1 ? 'page' : 'pages'}` : 'PDF document';
    if (detail.url.startsWith('file:///')) {
      const name = decodeURIComponent(detail.url.slice('file:///'.length));
      return name ? `${name} · ${pages}` : pages;
    }
    try {
      return `${new URL(detail.url).hostname.replace(/^www\./, '')} · ${pages}`;
    } catch {
      return pages;
    }
  }
  if (detail.source_type === 'youtube') {
    return detail.author || 'YouTube video';
  }
  try {
    return new URL(detail.url).hostname.replace(/^www\./, '');
  } catch {
    return detail.url;
  }
}

function noteKind(note: LibraryNote): 'passage' | 'ai' | 'own' {
  if (note.source_text?.trim() && note.body.trim() === note.source_text.trim()) return 'passage';
  const drafted = Boolean(note.instruction)
    || /^\s*(\*\*)?Main idea:/i.test(note.body)
    || /^\*\*.*?\*\*/.test(note.body)
    || /^[^\n]+\n+(?:\s*[-•*]\s+[^\n]+(?:\n+|$)){2,}$/.test(note.body.trim());
  return drafted ? 'ai' : 'own';
}

const NOTE_KIND_LABEL = { passage: 'Saved passage', ai: 'AI note', own: 'Your note' } as const;

function ChatRow({ role, avatar, children }: { role: 'user' | 'assistant'; avatar: ReactNode; children: ReactNode }) {
  return (
    <div className={`lib-chat-msg ${role}`}>
      <span className="lib-chat-avatar" aria-hidden="true">{avatar}</span>
      <div className="lib-chat-column">
        <span className="lib-chat-sender">{role === 'user' ? 'You' : 'Noetix'}</span>
        {children}
      </div>
    </div>
  );
}

function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return '';
  return new Date(time).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

const PDF_SPLIT_KEY = 'noetix.library.pdfSplitRatio';
const DEFAULT_PDF_SPLIT = 0.52;
const MIN_PDF_SPLIT = 0.28;
const MAX_PDF_SPLIT = 0.76;

function readStoredPdfSplit(): number {
  try {
    const parsed = Number(localStorage.getItem(PDF_SPLIT_KEY));
    if (Number.isFinite(parsed) && parsed >= MIN_PDF_SPLIT && parsed <= MAX_PDF_SPLIT) return parsed;
  } catch { /* ignore */ }
  return DEFAULT_PDF_SPLIT;
}

export function ItemDetailView({
  token,
  sourceType,
  sourceId,
  railOpen = true,
  onToggleRail,
  onBack,
  onDeleted,
  onCountsChanged,
  onUsageChanged,
  onSelectPdf,
  userInitial,
  userAvatarUrl,
}: {
  token: string;
  userInitial: string;
  userAvatarUrl?: string;
  sourceType: SourceType;
  sourceId: string;
  railOpen?: boolean;
  onToggleRail?: () => void;
  onBack: () => void;
  onDeleted: (contentId: string) => void;
  onCountsChanged: (
    contentId: string,
    patch: Partial<Pick<LibraryItemSummary, 'notes_count' | 'highlights_count' | 'conversations_count' | 'decks_count'>>,
  ) => void;
  onUsageChanged?: () => void;
  onSelectPdf?: (sha256: string) => void;
}) {
  const [detail, setDetail] = useState<LibraryItemDetail | null>(null);
  const [decks, setDecks] = useState<SavedDeck[] | null>(null);
  const detailId = detail?.id;
  useEffect(() => {
    setDecks(null);
    if (!detailId) return;
    let active = true;
    // Any kind of item can have decks.
    listDecks(token, { contentId: detailId })
      .then((items) => { if (active) setDecks(items); })
      .catch(() => { if (active) setDecks([]); });
    return () => { active = false; };
  }, [token, detailId]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [billingError, setBillingError] = useState<unknown>(null);
  const [tab, setTab] = useState<DetailTab>('Summary');

  const [pdfBytes, setPdfBytes] = useState<ArrayBuffer | null>(null);
  const [readerOpen, setReaderOpen] = useState(true);
  const [pdfSplitRatio, setPdfSplitRatio] = useState<number>(readStoredPdfSplit);
  const [resizingPdf, setResizingPdf] = useState(false);
  const pdfSplitRef = useRef<HTMLDivElement>(null);
  const [targetPage, setTargetPage] = useState<{ page: number; seq: number } | null>(null);
  const [pdfAttachBusy, setPdfAttachBusy] = useState('');
  const [pdfAttachError, setPdfAttachError] = useState('');
  const [cloudSyncBusy, setCloudSyncBusy] = useState(false);
  /** Whether the plan has cloud PDF storage; `null` until known. */
  const [cloudIncluded, setCloudIncluded] = useState<boolean | null>(null);
  const localPdfInputRef = useRef<HTMLInputElement>(null);

  const [summaryBusy, setSummaryBusy] = useState(false);
  const [summaryStage, setSummaryStage] = useState('');
  const [summaryDraft, setSummaryDraft] = useState('');
  const [summaryError, setSummaryError] = useState('');
  const [pendingSelection, setPendingSelection] = useState<{ selectedText: string; text: string } | null>(null);

  const [copiedHighlightId, setCopiedHighlightId] = useState<string | null>(null);

  const [exportOpen, setExportOpen] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);
  const [exportFeedback, setExportFeedback] = useState<{ kind: 'success' | 'error'; message: string; url?: string; linkLabel?: string } | null>(null);
  const exportMenuRef = useRef<HTMLDivElement>(null);

  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const [noteComposerOpen, setNoteComposerOpen] = useState(false);
  const [newNoteBody, setNewNoteBody] = useState('');
  const [noteSource, setNoteSource] = useState('');
  const [noteInstruction, setNoteInstruction] = useState('');
  const [noteDrafting, setNoteDrafting] = useState(false);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [editingNoteBody, setEditingNoteBody] = useState('');
  const [noteBusy, setNoteBusy] = useState(false);
  const [noteError, setNoteError] = useState('');

  const [transcriptQuery, setTranscriptQuery] = useState('');

  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [chatLoading, setChatLoading] = useState(false);
  const [chatPrompt, setChatPrompt] = useState('');
  const [chatContext, setChatContext] = useState('');
  const [chatBusy, setChatBusy] = useState(false);
  const [chatError, setChatError] = useState('');
  const loadedConversationRef = useRef<string | null>(null);
  const chatBottomRef = useRef<HTMLDivElement>(null);

  function captureError(cause: unknown, setInline: (msg: string) => void, fallback: string) {
    if (isBillingError(cause)) {
      // The picked model left the plan: the next try runs the plan default.
      if (cause.code === 'model_not_in_plan') writeModelChoice('auto');
      setBillingError(cause);
      setInline('');
    } else {
      setInline(cause instanceof Error ? cause.message : fallback);
    }
  }

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    setBillingError(null);
    setDetail(null);
    setTab('Summary');
    setPdfBytes(null);
    setReaderOpen(true);
    setTargetPage(null);
    setPdfAttachBusy('');
    setPdfAttachError('');
    setSummaryBusy(false);
    setSummaryStage('');
    setSummaryDraft('');
    setSummaryError('');
    setPendingSelection(null);
    setConfirmDelete(false);
    setExportOpen(false);
    setExportFeedback(null);
    setNoteComposerOpen(false);
    setNoteSource('');
    setNoteInstruction('');
    setEditingNoteId(null);
    setTranscriptQuery('');
    setMessages([]);
    setChatContext('');
    setChatError('');
    loadedConversationRef.current = null;

    void Promise.all([
      getLibraryItem(token, sourceType, sourceId),
      sourceType === 'pdf' ? readWebPdfBytes(sourceId) : Promise.resolve(null),
    ])
      .then(async ([loaded, localBytes]) => {
        if (!active) return;
        setDetail(loaded);
        setActiveConversationId(loaded.conversations[0]?.id ?? null);
        if (localBytes) {
          setPdfBytes(localBytes);
          return;
        }
        if (sourceType === 'pdf' && loaded.has_cloud_file) {
          setPdfAttachBusy('Downloading PDF from cloud…');
          try {
            const remoteBytes = await downloadCloudPdfBytes(token, sourceId);
            if (!active) return;
            setPdfBytes(remoteBytes);
            void saveWebPdfBytes(sourceId, `${loaded.title || 'document'}.pdf`, remoteBytes.slice(0));
          } catch (cloudErr) {
            if (active) {
              setPdfAttachError(cloudErr instanceof Error ? cloudErr.message : 'Could not download synced PDF.');
            }
          } finally {
            if (active) setPdfAttachBusy('');
          }
        }
      })
      .catch((cause) => {
        if (!active) return;
        setError(cause instanceof Error ? cause.message : 'Could not load this item.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [token, sourceType, sourceId]);

  useEffect(() => {
    if (!detail || detail.source_type !== 'pdf' || detail.index_status !== 'indexing') return;
    const timer = window.setInterval(() => {
      void getLibraryItem(token, 'pdf', detail.source_id)
        .then((fresh) => {
          setDetail((current) =>
            current && current.id === fresh.id ? { ...current, index_status: fresh.index_status } : current,
          );
        })
        .catch(() => undefined);
    }, 3_000);
    return () => window.clearInterval(timer);
  }, [token, detail?.id, detail?.source_type, detail?.source_id, detail?.index_status]);

  useEffect(() => {
    if (!exportOpen) return;
    const onOutside = (event: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(event.target as Node)) {
        setExportOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, [exportOpen]);

  useEffect(() => {
    if (tab !== 'Chat' || !activeConversationId || chatBusy) return;
    if (loadedConversationRef.current === activeConversationId) return;
    let active = true;
    const requested = activeConversationId;
    loadedConversationRef.current = requested;
    setChatLoading(true);
    setChatError('');

    void getConversation(token, requested)
      .then((res) => {
        if (active && loadedConversationRef.current === requested) {
          setMessages(res.messages);
        }
      })
      .catch((cause) => {
        if (active) {
          if (loadedConversationRef.current === requested) loadedConversationRef.current = null;
          setChatError(cause instanceof Error ? cause.message : 'Could not load conversation.');
        }
      })
      .finally(() => {
        if (active) setChatLoading(false);
      });

    return () => {
      active = false;
    };
  }, [tab, activeConversationId, chatBusy, token]);

  useEffect(() => {
    if (tab !== 'Chat') return;
    const list = chatBottomRef.current?.parentElement;
    list?.scrollTo({ top: list.scrollHeight, behavior: 'smooth' });
  }, [messages, chatBusy, tab]);

  // Asked only when there is a file on this device that is not in the cloud yet.
  // Above the early returns below: hooks must run on every render.
  const canOfferCloud = Boolean(detail && detail.source_type === 'pdf' && pdfBytes && !detail.has_cloud_file && detail.cloud_storage_configured);
  useEffect(() => {
    if (!canOfferCloud) return;
    let active = true;
    void getBillingEntitlements(token)
      .then(({ quotas }) => {
        if (active) setCloudIncluded(quotas.find((quota) => quota.key === 'pdf_cloud_storage_mb')?.included ?? true);
      })
      .catch(() => { if (active) setCloudIncluded(true); });
    return () => { active = false; };
  }, [canOfferCloud, token]);

  if (loading) {
    return (
      <div className="lib-detail-state">
        <div className="lib-skeleton-head" />
        <div className="lib-skeleton-line" />
        <div className="lib-skeleton-line short" />
        <div className="lib-skeleton-block" />
      </div>
    );
  }

  if (error || !detail) {
    return (
      <div className="lib-detail-state">
        <button type="button" className="lib-back" onClick={onBack}>
          <ArrowLeft size={15} />
          <span>Back to Library</span>
        </button>
        <div className="inline-error" role="alert">{error || 'Item not found.'}</div>
      </div>
    );
  }

  const youtubeVideoId = detail.source_type === 'youtube' ? detail.source_id : null;
  const tabs: DetailTab[] = detail.source_type === 'youtube'
    ? ['Summary', 'Transcript', 'Highlights', 'Notes', 'Chat', 'Slides']
    : ['Summary', 'Highlights', 'Notes', 'Chat', 'Slides'];

  const hasExportableContent = buildExportDocuments(detail).length > 0;
  const segments = detail.transcript?.segments ?? [];
  const filteredSegments = transcriptQuery.trim()
    ? segments.filter((seg) => seg.text.toLowerCase().includes(transcriptQuery.trim().toLowerCase()))
    : segments;
  // Keyed by line, so searching keeps each line's highlights.
  const highlightedLines = tab === 'Transcript'
    ? new Map(highlightTranscript(segments, detail.highlights).map((parts, index) => [segments[index], parts]))
    : null;

  const userAvatar = userAvatarUrl
    ? <img src={userAvatarUrl} alt="" referrerPolicy="no-referrer" />
    : userInitial;

  const showSplitReader = detail.source_type === 'pdf' && Boolean(pdfBytes) && readerOpen;
  const handlePageJump = (page: number) => {
    if (!pdfBytes) return;
    setReaderOpen(true);
    setTargetPage({ page, seq: Date.now() });
  };
  const pageJumpHandler = detail.source_type === 'pdf' && pdfBytes ? handlePageJump : undefined;

  async function handleAttachLocalPdf(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !detail) return;
    setPdfAttachError('');
    setPdfAttachBusy('Loading PDF…');
    try {
      const saved = await saveWebPdf(file);
      if (saved.id === detail.source_id) {
        setPdfBytes(saved.bytes);
        setReaderOpen(true);
        return;
      }
      setPdfAttachBusy('Reading pages…');
      const { extractWebPdf } = await import('./pdf/web-pdf.extract');
      const extracted = await extractWebPdf(saved.bytes, (done, totalPages) => {
        setPdfAttachBusy(`Reading page ${done} of ${totalPages}…`);
      });
      await savePdf(token, {
        url: null,
        fileName: saved.fileName,
        title: extracted.title || saved.fileName.replace(/\.pdf$/i, '') || saved.fileName,
        fileSha256: saved.id,
        pages: extracted.pages,
        outline: extracted.outline,
      });
      onUsageChanged?.();
      onSelectPdf?.(saved.id);
    } catch (cause) {
      captureError(cause, setPdfAttachError, 'Could not load this PDF.');
    } finally {
      setPdfAttachBusy('');
    }
  }

  async function handleSummarizePdf(force = false) {
    if (!detail || detail.source_type !== 'pdf' || summaryBusy) return;
    setSummaryBusy(true);
    setSummaryStage('');
    setSummaryDraft('');
    setSummaryError('');
    setBillingError(null);
    try {
      const result = await streamPdfSummary(
        token,
        { contentId: detail.id, forceRegenerate: force },
        {
          onDelta: (delta) => {
            setSummaryStage('');
            setSummaryDraft((curr) => curr + delta);
          },
          onStage: setSummaryStage,
        },
      );
      setDetail((curr) =>
        curr
          ? {
              ...curr,
              summary: {
                id: curr.summary?.id ?? `saved-${Date.now()}`,
                type: curr.summary?.type ?? 'detailed',
                text: result,
                output_language: curr.summary?.output_language ?? null,
              },
            }
          : curr,
      );
      onUsageChanged?.();
    } catch (cause) {
      captureError(cause, setSummaryError, 'Could not summarize this PDF.');
    } finally {
      setSummaryBusy(false);
      setSummaryStage('');
      setSummaryDraft('');
    }
  }

  async function handleReaderAction(action: ReaderAction) {
    if (!detail) return;
    if (action.kind === 'highlight' && action.color) {
      const tempId = `pending-${Date.now()}`;
      const optimistic = {
        id: tempId,
        selected_text: action.text,
        color: action.color,
        anchor_data: action.anchor,
        created_at: new Date().toISOString(),
      };
      const prev = detail.highlights;
      const next = [...prev, optimistic];
      setDetail({ ...detail, highlights: next });
      onCountsChanged(detail.id, { highlights_count: next.length });
      try {
        const saved = await createHighlight(token, detail.id, {
          selected_text: action.text,
          color: action.color,
          anchor_data: action.anchor,
        });
        setDetail((curr) => {
          if (!curr) return curr;
          const withoutTemp = curr.highlights.filter((row) => row.id !== tempId && row.id !== saved.id);
          const merged = [...withoutTemp, saved];
          onCountsChanged(curr.id, { highlights_count: merged.length });
          return { ...curr, highlights: merged };
        });
        onUsageChanged?.();
      } catch (cause) {
        setDetail((curr) => (curr ? { ...curr, highlights: prev } : curr));
        onCountsChanged(detail.id, { highlights_count: prev.length });
        captureError(cause, setSummaryError, 'Could not save highlight.');
      }
      return;
    }

    if (action.kind === 'summary') {
      setTab('Summary');
      setSummaryError('');
      setBillingError(null);
      setPendingSelection({ selectedText: action.text, text: '' });
      try {
        const text = await streamSelectionSummary(
          token,
          { contentId: detail.id, selectionText: action.text },
          (delta) => setPendingSelection((curr) => (curr ? { ...curr, text: curr.text + delta } : curr)),
        );
        setPendingSelection(null);
        setDetail((curr) =>
          curr
            ? {
                ...curr,
                selection_summaries: [
                  { id: `saved-${Date.now()}`, selected_text: action.text, text },
                  ...curr.selection_summaries.filter((row) => row.selected_text !== action.text),
                ],
              }
            : curr,
        );
        onUsageChanged?.();
      } catch (cause) {
        setPendingSelection(null);
        captureError(cause, setSummaryError, 'Could not summarize this passage.');
      }
      return;
    }

    if (action.kind === 'note') {
      setTab('Notes');
      setEditingNoteId(null);
      setNoteSource(action.text);
      setNewNoteBody('');
      setNoteInstruction('');
      setNoteError('');
      setNoteComposerOpen(true);
      return;
    }

    if (action.kind === 'chat') {
      setTab('Chat');
      setChatContext(action.text);
      setChatError('');
    }
  }

  async function handleNotionExport() {
    if (!detail || exportBusy) return;
    setExportBusy(true);
    setExportFeedback(null);
    setBillingError(null);
    setExportOpen(false);
    try {
      const result = await exportToNotion(token, detail);
      setExportFeedback({ kind: 'success', message: 'Exported to Notion.', url: result.page_url });
      onUsageChanged?.();
    } catch (cause) {
      if (isBillingError(cause)) {
        setBillingError(cause);
      } else {
        setExportFeedback({
          kind: 'error',
          message: cause instanceof Error ? cause.message : 'Could not export to Notion.',
        });
      }
    } finally {
      setExportBusy(false);
    }
  }

  async function handleObsidianExport() {
    if (!detail || exportBusy) return;
    setExportBusy(true);
    setExportFeedback(null);
    setBillingError(null);
    setExportOpen(false);
    try {
      const path = await exportToObsidian(token, detail);
      setExportFeedback({ kind: 'success', message: `Opening “${path}” in Obsidian. Allow your browser to open the app if asked. Nothing opened? Your note is copied: install Obsidian and export again, or paste it anywhere.`, url: 'https://obsidian.md/download', linkLabel: 'Get Obsidian' });
      onUsageChanged?.();
    } catch (cause) {
      if (isBillingError(cause)) {
        setBillingError(cause);
      } else {
        setExportFeedback({
          kind: 'error',
          message: cause instanceof Error ? cause.message : 'Could not export to Obsidian.',
        });
      }
    } finally {
      setExportBusy(false);
    }
  }

  async function handleDeleteItem() {
    if (!detail || deleteBusy) return;
    setDeleteBusy(true);
    try {
      await deleteLibraryItem(token, detail.id);
      if (detail.source_type === 'pdf') await deleteWebPdf(detail.source_id);
      onDeleted(detail.id);
      onUsageChanged?.();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not delete item.');
      setDeleteBusy(false);
      setConfirmDelete(false);
    }
  }

  async function handleCreateNote(event: FormEvent) {
    event.preventDefault();
    const body = newNoteBody.trim() || noteSource.trim();
    if (!detail || !body || noteBusy) return;
    setNoteBusy(true);
    setNoteError('');
    setBillingError(null);
    try {
      const created = await createNote(token, detail.id, body, noteSource || null);
      const nextNotes = [...detail.notes, created];
      setDetail({ ...detail, notes: nextNotes });
      onCountsChanged(detail.id, { notes_count: nextNotes.length });
      onUsageChanged?.();
      setNewNoteBody('');
      setNoteSource('');
      setNoteInstruction('');
      setNoteComposerOpen(false);
    } catch (cause) {
      captureError(cause, setNoteError, 'Could not save note.');
    } finally {
      setNoteBusy(false);
    }
  }

  async function handleDraftNote() {
    if (!detail || noteDrafting || noteBusy) return;
    setNoteDrafting(true);
    setNoteError('');
    setBillingError(null);
    try {
      const draft = await draftWebpageNote(token, {
        contentId: detail.id,
        selectedText: noteSource,
        instruction: noteInstruction.trim(),
      });
      const created = await createNote(token, detail.id, draft.body, noteSource || null);
      const nextNotes = [...detail.notes, created];
      setDetail({ ...detail, notes: nextNotes });
      onCountsChanged(detail.id, { notes_count: nextNotes.length });
      onUsageChanged?.();
      setNewNoteBody('');
      setNoteSource('');
      setNoteInstruction('');
      setNoteComposerOpen(false);
    } catch (cause) {
      captureError(cause, setNoteError, 'Could not draft note.');
    } finally {
      setNoteDrafting(false);
    }
  }

  async function handleUpdateNote(note: LibraryNote) {
    if (!detail || !editingNoteBody.trim() || noteBusy) return;
    setNoteBusy(true);
    setNoteError('');
    try {
      const updated = await updateNote(token, note.id, editingNoteBody.trim());
      setDetail({
        ...detail,
        notes: detail.notes.map((row) => (row.id === note.id ? { ...row, ...updated } : row)),
      });
      setEditingNoteId(null);
      setEditingNoteBody('');
    } catch (cause) {
      captureError(cause, setNoteError, 'Could not update note.');
    } finally {
      setNoteBusy(false);
    }
  }

  async function handleDeleteNote(noteId: string) {
    if (!detail) return;
    const prev = detail.notes;
    const nextNotes = prev.filter((row) => row.id !== noteId);
    setDetail({ ...detail, notes: nextNotes });
    onCountsChanged(detail.id, { notes_count: nextNotes.length });
    try {
      await deleteNote(token, noteId);
      onUsageChanged?.();
    } catch (cause) {
      setDetail({ ...detail, notes: prev });
      onCountsChanged(detail.id, { notes_count: prev.length });
      captureError(cause, setNoteError, 'Could not delete note.');
    }
  }

  async function handleDeleteHighlight(highlightId: string) {
    if (!detail) return;
    const prev = detail.highlights;
    const next = prev.filter((row) => row.id !== highlightId);
    setDetail({ ...detail, highlights: next });
    onCountsChanged(detail.id, { highlights_count: next.length });
    try {
      await deleteHighlight(token, highlightId);
      onUsageChanged?.();
    } catch {
      setDetail({ ...detail, highlights: prev });
      onCountsChanged(detail.id, { highlights_count: prev.length });
    }
  }

  async function handleSendChat(event: FormEvent) {
    event.preventDefault();
    const prompt = chatPrompt.trim();
    if (!detail || !prompt || chatBusy) return;
    const passage = chatContext.trim();
    const sentBody = passage ? `Selected passage:\n> ${passage}\n\nQuestion: ${prompt}` : prompt;
    const visibleBody = passage ? `“${passage}”\n\n${prompt}` : prompt;

    setChatError('');
    setBillingError(null);
    setChatPrompt('');
    setChatContext('');
    setChatBusy(true);
    setMessages((rows) => [...rows, { role: 'user', body: visibleBody }]);

    const appendDelta = (delta: string) => {
      setMessages((rows) => {
        const last = rows[rows.length - 1];
        if (last?.role === 'assistant') {
          return [...rows.slice(0, -1), { ...last, body: last.body + delta }];
        }
        return [...rows, { role: 'assistant', body: delta }];
      });
    };

    try {
      const { conversationId: resolvedId } = await streamChatMessage(
        token,
        { contentId: detail.id, conversationId: activeConversationId, body: sentBody },
        appendDelta,
      );
      if (resolvedId) {
        loadedConversationRef.current = resolvedId;
        setActiveConversationId(resolvedId);
        if (!detail.conversations.some((conv) => conv.id === resolvedId)) {
          const updatedConvs = [
            { id: resolvedId, title: prompt.slice(0, 120), updated_at: new Date().toISOString() },
            ...detail.conversations,
          ];
          setDetail({ ...detail, conversations: updatedConvs });
          onCountsChanged(detail.id, { conversations_count: updatedConvs.length });
        }
      }
      onUsageChanged?.();
    } catch (cause) {
      captureError(cause, setChatError, 'Chat is temporarily unavailable.');
    } finally {
      setChatBusy(false);
    }
  }

  async function handleCloudSync() {
    if (!detail || detail.source_type !== 'pdf' || !pdfBytes || cloudSyncBusy) return;
    setCloudSyncBusy(true);
    setPdfAttachError('');
    setBillingError(null);
    try {
      const result = await syncPdfToCloud(token, detail.source_id, pdfBytes.slice(0));
      setDetail((curr) =>
        curr ? { ...curr, has_cloud_file: result.has_cloud_file, file_size_bytes: result.file_size_bytes } : curr,
      );
      onUsageChanged?.();
    } catch (cause) {
      captureError(cause, setPdfAttachError, 'Could not sync this PDF to cloud storage.');
    } finally {
      setCloudSyncBusy(false);
    }
  }

  function startPdfResize(event: ReactPointerEvent<HTMLDivElement>) {
    const container = pdfSplitRef.current;
    if (!container) return;
    event.preventDefault();
    const rect = container.getBoundingClientRect();
    let latestRatio = pdfSplitRatio;
    setResizingPdf(true);
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';

    const onMove = (moveEvent: PointerEvent) => {
      const next = (moveEvent.clientX - rect.left) / rect.width;
      latestRatio = Math.max(MIN_PDF_SPLIT, Math.min(MAX_PDF_SPLIT, next));
      setPdfSplitRatio(latestRatio);
    };
    const onUp = () => {
      setResizingPdf(false);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      try {
        localStorage.setItem(PDF_SPLIT_KEY, latestRatio.toFixed(4));
      } catch { /* ignore */ }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }

  const workspaceBody = (
    <>
      <div className="lib-detail-top">
        <div className="lib-detail-top-left">
          {!railOpen && onToggleRail && (
            <button
              type="button"
              className="lib-action lib-rail-show-btn"
              title="Show library sidebar"
              onClick={onToggleRail}
            >
              <PanelLeftOpen size={14} />
              <span>Library</span>
            </button>
          )}
          <button type="button" className="lib-back" onClick={onBack}>
            <ArrowLeft size={15} />
            <span>Library</span>
          </button>
        </div>

        <div className="lib-detail-actions">
          {detail.source_type === 'pdf' && detail.has_cloud_file && (
            <span className="lib-cloud-badge" title="The PDF file is saved to your account, so it opens on all your devices">
              <Cloud size={13} />
              <span>Saved to cloud</span>
            </span>
          )}
          {detail.source_type === 'pdf' && pdfBytes && !readerOpen && (
            <button type="button" className="lib-action" onClick={() => setReaderOpen(true)}>
              <BookOpen size={14} />
              <span>Show PDF</span>
            </button>
          )}
          {isHttpUrl(detail.url) && (
            <a className="lib-action" href={detail.url} target="_blank" rel="noreferrer">
              <ExternalLink size={14} />
              <span>Open original</span>
            </a>
          )}
          <div className="lib-export-wrap" ref={exportMenuRef}>
            <button
              type="button"
              className="lib-action"
              disabled={!hasExportableContent || exportBusy}
              onClick={() => setExportOpen((open) => !open)}
            >
              <Download size={14} />
              <span>{exportBusy ? 'Exporting…' : 'Export'}</span>
            </button>
            {exportOpen && (
              <div className="lib-export-menu" role="menu">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    downloadLibraryExport(detail, 'md');
                    setExportOpen(false);
                  }}
                >
                  Download Markdown (.md)
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    downloadLibraryExport(detail, 'txt');
                    setExportOpen(false);
                  }}
                >
                  Download Plain Text (.txt)
                </button>
                <button type="button" role="menuitem" onClick={() => void handleNotionExport()}>
                  Export to Notion
                </button>
                <button type="button" role="menuitem" onClick={() => void handleObsidianExport()}>
                  Export to Obsidian
                </button>
              </div>
            )}
          </div>

          {!confirmDelete ? (
            <button
              type="button"
              className="lib-action danger"
              title="Remove from library"
              aria-label="Delete"
              onClick={() => setConfirmDelete(true)}
            >
              <Trash2 size={14} />
            </button>
          ) : (
            <div className="lib-confirm-delete">
              <span className="lib-confirm-note">
                {detail.source_type === 'pdf'
                  ? 'Removes its summary, notes, highlights, chats, and the file copies in the cloud and this browser.'
                  : 'Removes its summary, notes, highlights and chats.'}
              </span>
              <button
                type="button"
                className="lib-confirm-yes"
                disabled={deleteBusy}
                onClick={() => void handleDeleteItem()}
              >
                {deleteBusy ? 'Deleting…' : 'Confirm delete'}
              </button>
              <button
                type="button"
                className="lib-confirm-no"
                disabled={deleteBusy}
                onClick={() => setConfirmDelete(false)}
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      </div>

      {exportFeedback && (
        <div className={`lib-feedback ${exportFeedback.kind}`} role="status">
          <span>{exportFeedback.message}</span>
          {exportFeedback.url && (
            <a href={exportFeedback.url} target="_blank" rel="noreferrer">
              {exportFeedback.linkLabel ?? 'Open in Notion'} <ExternalLink size={12} />
            </a>
          )}
          {exportFeedback.kind === 'error' && exportFeedback.message.toLowerCase().includes('notion') && (
            <a href="/account/preferences#integrations">Connect Notion</a>
          )}
        </div>
      )}

      {billingError !== null && (
        <div style={{ marginTop: 14 }}>
          <QuotaAlert error={billingError} onDismiss={() => setBillingError(null)} />
        </div>
      )}

      {canOfferCloud && cloudIncluded !== null && (
        <CloudSyncNotice included={cloudIncluded} busy={cloudSyncBusy} error={pdfAttachError} onSave={() => void handleCloudSync()} />
      )}

      {detail.source_type === 'pdf' && !pdfBytes && (
        <div className="lib-pdf-local-banner">
          <input ref={localPdfInputRef} type="file" accept="application/pdf,.pdf" hidden onChange={(e) => void handleAttachLocalPdf(e)} />
          <p>
            <strong>The PDF file isn’t in this browser.</strong> Your summary, notes and highlights are saved. Choose the same file from your device to see its pages, highlight and jump to citations.
          </p>
          <button
            type="button"
            className="button button-light lib-btn-sm"
            disabled={Boolean(pdfAttachBusy)}
            onClick={() => localPdfInputRef.current?.click()}
          >
            {pdfAttachBusy ? <Loader2 size={13} className="spin" /> : <FileUp size={13} />}
            <span>{pdfAttachBusy || 'Load local PDF'}</span>
          </button>
          {pdfAttachError && <div className="inline-error" role="alert" style={{ width: '100%' }}>{pdfAttachError}</div>}
        </div>
      )}

      <header className={`lib-detail-header ${detail.source_type}`}>
        {youtubeVideoId && (
          <a
            className="lib-detail-thumb"
            href={`https://www.youtube.com/watch?v=${encodeURIComponent(youtubeVideoId)}`}
            target="_blank"
            rel="noreferrer"
            aria-label="Watch on YouTube"
          >
            <img
              src={`https://i.ytimg.com/vi/${encodeURIComponent(youtubeVideoId)}/mqdefault.jpg`}
              alt=""
              onError={(e) => { e.currentTarget.hidden = true; }}
            />
          </a>
        )}
        <div className="lib-detail-heading">
          <p className="lib-detail-meta">
            <b>{sourceLabel(detail.source_type)}</b>
            <span aria-hidden="true">·</span>
            <span dir="auto">{formatOrigin(detail)}</span>
            {detail.source_type === 'pdf' && detail.size_class === 'large' && detail.index_status === 'indexing' && (
              <span className="lib-pdf-index-pill"><Loader2 size={11} className="spin" />Indexing for deep Q&amp;A…</span>
            )}
            {detail.source_type === 'pdf' && detail.size_class === 'large' && detail.index_status === 'ready' && (
              <span className="lib-pdf-index-pill ready"><Check size={11} />Deep Q&amp;A ready</span>
            )}
          </p>
          <h2 dir="auto">{detail.title}</h2>
        </div>
      </header>

      <nav className="lib-tabs" aria-label="Item sections">
        {tabs.map((item) => {
          const count =
            item === 'Highlights'
              ? detail.highlights.length
              : item === 'Notes'
              ? detail.notes.length
              : item === 'Transcript'
              ? segments.length
              : item === 'Chat'
              ? detail.conversations.length
              : item === 'Slides'
              ? decks?.length ?? 0
              : 0;
          return (
            <button
              key={item}
              type="button"
              className={`lib-tab${tab === item ? ' active' : ''}`}
              onClick={() => setTab(item)}
            >
              <span>{item}</span>
              {count > 0 && <small>{count}</small>}
            </button>
          );
        })}
      </nav>

      {/* Only where this page asks the AI for something. */}
      {(tab === 'Chat'
        || (tab === 'Summary' && detail.source_type === 'pdf')
        || (tab === 'Notes' && detail.source_type !== 'youtube')) && (
        <ModelPicker
          token={token}
          quotaKey={tab === 'Chat' ? 'chat_messages' : tab === 'Notes' ? 'note_drafts' : 'basic_summaries'}
          busy={summaryBusy || chatBusy || noteDrafting}
        />
      )}

      <div className="lib-tab-body">
        {tab === 'Slides' && (
          <Suspense fallback={<div className="deck-empty">Loading slides…</div>}>
            <LazyDeckShelf token={token} sourceType={detail.source_type} sourceId={detail.source_id} decks={decks} onChanged={(next) => { setDecks(next); onCountsChanged(detail.id, { decks_count: next.length }); }}/>
          </Suspense>
        )}
        {tab === 'Summary' && (
          <div className="lib-summary-pane">
            {summaryError && <div className="inline-error" role="alert">{summaryError}</div>}
            {summaryBusy && summaryStage && (
              <div className="lib-stage-banner" role="status">
                <Loader2 size={13} className="spin" />
                <span>{summaryStage}</span>
              </div>
            )}

            {detail.source_type === 'pdf' && (detail.summary?.text || summaryDraft) && (
              <div className="lib-summary-actions">
                <button
                  type="button"
                  className="button button-light lib-btn-sm"
                  disabled={summaryBusy}
                  onClick={() => void handleSummarizePdf(true)}
                >
                  <RefreshCw size={13} className={summaryBusy ? 'spin' : undefined} />
                  <span>{summaryBusy ? 'Summarizing…' : 'Regenerate summary'}</span>
                </button>
              </div>
            )}

            {summaryDraft || detail.summary?.text ? (
              <SummaryBrief
                key={`${detail.id}-${summaryBusy ? 'draft' : 'saved'}`}
                kind="source"
                label={`${detail.source_type === 'youtube' ? 'Video' : detail.source_type === 'pdf' ? 'PDF' : 'Page'} brief`}
                text={summaryDraft || detail.summary!.text}
                youtubeVideoId={youtubeVideoId}
                onPageJump={pageJumpHandler}
              />
            ) : (
              <div className="lib-empty-section">
                <h3>No <mark>summary</mark> yet</h3>
                {detail.source_type === 'pdf' ? (
                  <>
                    <p>Generate an overview and key takeaways grounded in this PDF with clickable page citations.</p>
                    <button
                      type="button"
                      className="button button-primary lib-btn-sm"
                      disabled={summaryBusy}
                      onClick={() => void handleSummarizePdf(false)}
                    >
                      {summaryBusy ? <Loader2 size={14} className="spin" /> : <WandSparkles size={14} />}
                      <span>{summaryBusy ? (summaryStage || 'Summarizing…') : 'Summarize PDF'}</span>
                    </button>
                  </>
                ) : (
                  <p>Open this source in the Noetix Chrome extension to generate a summary.</p>
                )}
              </div>
            )}

            {pendingSelection && (
              <SummaryBrief
                kind="passage"
                label="Summarizing passage…"
                passage={pendingSelection.selectedText}
                text={pendingSelection.text || 'Reading passage…'}
                youtubeVideoId={youtubeVideoId}
                onPageJump={pageJumpHandler}
              />
            )}

            {detail.selection_summaries.map((item) => (
              <SummaryBrief
                key={item.id}
                kind="passage"
                label="Passage brief"
                passage={item.selected_text}
                text={item.text}
                youtubeVideoId={youtubeVideoId}
                onPageJump={pageJumpHandler}
              />
            ))}
          </div>
        )}

        {tab === 'Highlights' && (
          <div className="lib-highlights-pane">
            {detail.highlights.length === 0 ? (
              <div className="lib-empty-section">
                <h3>No <mark>highlights</mark> yet</h3>
                <p>
                  {youtubeVideoId
                    ? 'Press Highlight on the YouTube player, or select text in the extension’s Transcript tab.'
                    : showSplitReader
                    ? 'Select any text on the PDF pages to highlight it in 7 colors.'
                    : 'Highlight passages in the Web PDF Reader or Chrome extension to collect them here.'}
                </p>
              </div>
            ) : (
              <div className="lib-highlight-list">
                <div className="lib-section-bar">
                  <h3>Highlights <small>{detail.highlights.length}</small></h3>
                </div>
                <ColorFiltered highlights={detail.highlights}>
                  {(shown) => shown.map((item) => {
                  const start = highlightStart(item);
                  // A highlight's annotation is the note quoting it from inside its time range.
                  const annotation = start === null ? undefined : detail.notes.find((note) =>
                    note.source_text === item.selected_text && note.start_seconds !== null
                    && note.start_seconds >= start - 0.5 && note.start_seconds <= Number(item.anchor_data?.end_seconds) + 0.5);
                  return (
                  <article key={item.id} className={`lib-highlight-card ${item.color}`}>
                    <div className="lib-highlight-foot">
                      {start !== null && youtubeVideoId ? (
                        <a
                          className="lib-ts-pill"
                          href={`https://www.youtube.com/watch?v=${encodeURIComponent(youtubeVideoId)}&t=${Math.floor(start)}s`}
                          target="_blank"
                          rel="noreferrer"
                        >
                          {formatSeconds(start)}
                        </a>
                      ) : <span>{formatShortDate(item.created_at)}</span>}
                      <div className="lib-card-actions">
                        <button
                          type="button"
                          title="Copy highlight"
                          onClick={() => {
                            void navigator.clipboard.writeText(item.selected_text).catch(() => undefined);
                            setCopiedHighlightId(item.id);
                            window.setTimeout(() => setCopiedHighlightId(null), 1500);
                          }}
                        >
                          {copiedHighlightId === item.id ? <Check size={13} /> : <Copy size={13} />}
                        </button>
                        <button
                          type="button"
                          className="danger"
                          title="Remove highlight"
                          onClick={() => void handleDeleteHighlight(item.id)}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                    <p dir="auto">
                      <mark>{item.selected_text}</mark>
                    </p>
                    {annotation && <p className="lib-highlight-note" dir="auto">{annotation.body}</p>}
                  </article>
                  );
                })}
                </ColorFiltered>
              </div>
            )}
          </div>
        )}

        {tab === 'Notes' && (
          <div className="lib-notes-pane">
            <div className="lib-section-bar">
              <h3>Saved notes <small>{detail.notes.length}</small></h3>
              {!noteComposerOpen && (
                <button
                  type="button"
                  className="button button-primary lib-btn-sm"
                  onClick={() => {
                    setNoteComposerOpen(true);
                    setEditingNoteId(null);
                    setNoteError('');
                  }}
                >
                  <Plus size={14} />
                  <span>New note</span>
                </button>
              )}
            </div>

            {noteError && <div className="inline-error" role="alert">{noteError}</div>}

            {noteComposerOpen && (
              <form className="lib-note-composer" onSubmit={(e) => void handleCreateNote(e)}>
                {noteSource && (
                  <div className="lib-attached-quote">
                    <p dir="auto">“{noteSource}”</p>
                    <button type="button" title="Remove passage" onClick={() => setNoteSource('')}>×</button>
                  </div>
                )}
                <textarea
                  dir="auto"
                  rows={4}
                  placeholder="Write a note about this item…"
                  value={newNoteBody}
                  onChange={(e) => setNewNoteBody(e.target.value)}
                  disabled={noteBusy || noteDrafting}
                />
                {(detail.source_type === 'pdf' || detail.source_type === 'webpage') && (
                  <div className="lib-note-ai-row">
                    <input
                      type="text"
                      placeholder="Optional instruction for AI draft (e.g. explain simply)"
                      value={noteInstruction}
                      onChange={(e) => setNoteInstruction(e.target.value)}
                      disabled={noteBusy || noteDrafting}
                    />
                    <button
                      type="button"
                      className="button button-light lib-btn-sm"
                      disabled={noteBusy || noteDrafting}
                      onClick={() => void handleDraftNote()}
                    >
                      {noteDrafting ? <Loader2 size={13} className="spin" /> : <Sparkles size={13} />}
                      <span>{noteDrafting ? 'Drafting…' : 'Draft with AI'}</span>
                    </button>
                  </div>
                )}
                <div className="lib-note-composer-actions">
                  <button
                    type="button"
                    className="button button-light lib-btn-sm"
                    onClick={() => {
                      setNoteComposerOpen(false);
                      setNewNoteBody('');
                      setNoteSource('');
                      setNoteInstruction('');
                    }}
                    disabled={noteBusy || noteDrafting}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="button button-primary lib-btn-sm"
                    disabled={noteBusy || noteDrafting || !(newNoteBody.trim() || noteSource.trim())}
                  >
                    {noteBusy ? 'Saving…' : 'Save note'}
                  </button>
                </div>
              </form>
            )}

            {detail.notes.length === 0 && !noteComposerOpen ? (
              <div className="lib-empty-section">
                <h3>No <mark>notes</mark> yet</h3>
                <p>Add a personal note above, draft one with AI, or select text in the PDF reader.</p>
              </div>
            ) : (
              <div className="lib-note-list">
                {[...detail.notes].reverse().map((note) => (
                  <article key={note.id} className={`lib-note-card ${noteKind(note)}`}>
                    {note.start_seconds !== null && youtubeVideoId && (
                      <a
                        className="lib-ts-pill"
                        href={`https://www.youtube.com/watch?v=${encodeURIComponent(youtubeVideoId)}&t=${Math.floor(note.start_seconds)}s`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        <Play size={10} fill="currentColor" />
                        <span>{formatSeconds(note.start_seconds)}</span>
                      </a>
                    )}
                    {note.source_text && (
                      <blockquote className="lib-note-quote" dir="auto">
                        <mark>{note.source_text}</mark>
                      </blockquote>
                    )}
                    {editingNoteId === note.id ? (
                      <div className="lib-note-edit">
                        <textarea
                          dir="auto"
                          rows={3}
                          value={editingNoteBody}
                          onChange={(e) => setEditingNoteBody(e.target.value)}
                          disabled={noteBusy}
                        />
                        <div className="lib-note-composer-actions">
                          <button
                            type="button"
                            className="button button-light lib-btn-sm"
                            onClick={() => setEditingNoteId(null)}
                            disabled={noteBusy}
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            className="button button-primary lib-btn-sm"
                            disabled={noteBusy || !editingNoteBody.trim()}
                            onClick={() => void handleUpdateNote(note)}
                          >
                            {noteBusy ? 'Saving…' : 'Save'}
                          </button>
                        </div>
                      </div>
                    ) : noteKind(note) === 'passage' ? null : (
                      <div className="lib-note-body" dir="auto">
                        <MarkdownView text={note.body} youtubeVideoId={youtubeVideoId} onPageJump={pageJumpHandler} />
                      </div>
                    )}
                    <div className="lib-note-foot">
                      <span>
                        {NOTE_KIND_LABEL[noteKind(note)]}
                        {note.created_at ? ` · ${formatShortDate(note.created_at)}` : ''}
                      </span>
                      <div className="lib-card-actions">
                        <button
                          type="button"
                          title="Copy note"
                          onClick={() => {
                            void navigator.clipboard.writeText(note.body).catch(() => undefined);
                            setCopiedHighlightId(note.id);
                            window.setTimeout(() => setCopiedHighlightId(null), 1500);
                          }}
                        >
                          {copiedHighlightId === note.id ? <Check size={13} /> : <Copy size={13} />}
                        </button>
                        <button
                          type="button"
                          title="Edit note"
                          onClick={() => {
                            setEditingNoteId(note.id);
                            setEditingNoteBody(note.body);
                            setNoteComposerOpen(false);
                          }}
                        >
                          <Pencil size={13} />
                        </button>
                        <button
                          type="button"
                          className="danger"
                          title="Delete note"
                          onClick={() => void handleDeleteNote(note.id)}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === 'Transcript' && detail.source_type === 'youtube' && (
          <div className="lib-transcript-pane">
            <div className="lib-transcript-search">
              <Search size={14} />
              <input
                type="search"
                placeholder="Search transcript…"
                value={transcriptQuery}
                onChange={(e) => setTranscriptQuery(e.target.value)}
              />
            </div>
            {filteredSegments.length === 0 ? (
              <div className="lib-empty-section">
                <h3>{segments.length ? <>No matching <mark>lines</mark></> : <>No <mark>transcript</mark> here</>}</h3>
              </div>
            ) : (
              <div className="lib-transcript-list">
                {filteredSegments.map((seg, idx) => (
                  <div key={`${seg.start_seconds}-${idx}`} className="lib-transcript-row">
                    <a
                      className="lib-ts-pill"
                      href={`https://www.youtube.com/watch?v=${encodeURIComponent(detail.source_id)}&t=${Math.floor(seg.start_seconds)}s`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {formatSeconds(seg.start_seconds)}
                    </a>
                    <p dir="auto">
                      {highlightedLines?.get(seg)?.map((part, at) => (part.color
                        ? <mark key={at} className={`lib-ts-mark ${part.color}`}>{part.text}</mark>
                        : part.text)) ?? seg.text}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === 'Chat' && (
          <div className="lib-chat-pane">
            <div className="lib-chat-bar">
              {detail.conversations.length > 0 ? (
                <select
                  aria-label="Conversation"
                  value={activeConversationId ?? ''}
                  onChange={(e) => {
                    const nextId = e.target.value || null;
                    loadedConversationRef.current = null;
                    setMessages([]);
                    setActiveConversationId(nextId);
                  }}
                >
                  {detail.conversations.map((conv) => (
                    <option key={conv.id} value={conv.id}>
                      {conv.title || 'Conversation'}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="lib-chat-bar-label">Ask anything grounded in this source</span>
              )}
              <button
                type="button"
                className="button button-light lib-btn-sm"
                onClick={() => {
                  loadedConversationRef.current = null;
                  setActiveConversationId(null);
                  setMessages([]);
                  setChatError('');
                }}
              >
                <Plus size={13} />
                <span>New chat</span>
              </button>
            </div>

            <div className="lib-chat-messages">
              {chatLoading ? (
                <p className="lib-chat-status">Loading conversation…</p>
              ) : messages.length === 0 ? (
                <div className="lib-empty-section">
                  <h3>Ask this <mark>{detail.source_type === 'youtube' ? 'video' : detail.source_type === 'pdf' ? 'PDF' : 'page'}</mark> anything</h3>
                  <p>Answers stay grounded in what you saved{detail.source_type === 'pdf' ? ' and cite pages you can click' : ''}.</p>
                </div>
              ) : (
                messages.map((msg, idx) => (
                  <ChatRow
                    key={msg.id ?? `${msg.role}-${idx}`}
                    role={msg.role}
                    avatar={msg.role === 'user' ? userAvatar : <img src={brandMark} alt="" />}
                  >
                    <div className="lib-chat-bubble">
                      {msg.role === 'assistant' ? (
                        <>
                          <MarkdownView text={msg.body} youtubeVideoId={youtubeVideoId} onPageJump={pageJumpHandler} />
                          <button
                            type="button"
                            className="lib-chat-copy"
                            onClick={() => {
                              void navigator.clipboard.writeText(msg.body).catch(() => undefined);
                              setCopiedHighlightId(`msg-${idx}`);
                              window.setTimeout(() => setCopiedHighlightId(null), 1500);
                            }}
                          >
                            {copiedHighlightId === `msg-${idx}` ? <><Check size={11} />Copied</> : <><Copy size={11} />Copy</>}
                          </button>
                        </>
                      ) : (
                        <p dir={containsArabic(msg.body) ? 'rtl' : 'ltr'}>{msg.body}</p>
                      )}
                    </div>
                  </ChatRow>
                ))
              )}
              {chatBusy && messages[messages.length - 1]?.role !== 'assistant' && (
                <ChatRow role="assistant" avatar={<img src={brandMark} alt="" />}>
                  <div className="lib-chat-bubble thinking" role="status" aria-label="Thinking…"><i /><i /><i /></div>
                </ChatRow>
              )}
              <div ref={chatBottomRef} />
            </div>

            {chatError && <div className="inline-error" role="alert">{chatError}</div>}

            {chatContext && (
              <div className="lib-chat-context-chip">
                <span title={chatContext}>Context: “{chatContext}”</span>
                <button type="button" title="Remove context" onClick={() => setChatContext('')}>
                  <X size={13} />
                </button>
              </div>
            )}

            <form className="lib-chat-form" onSubmit={(e) => void handleSendChat(e)}>
              <input
                type="text"
                dir="auto"
                placeholder={`Ask about this ${detail.source_type === 'youtube' ? 'video' : detail.source_type === 'pdf' ? 'PDF' : 'page'}…`}
                value={chatPrompt}
                onChange={(e) => setChatPrompt(e.target.value)}
                disabled={chatBusy}
              />
              <button type="submit" disabled={chatBusy || !chatPrompt.trim()} aria-label="Send message">
                <Send size={15} />
              </button>
            </form>
          </div>
        )}
      </div>
    </>
  );

  return (
    <div className="lib-detail">
      {showSplitReader && pdfBytes ? (
        <div
          ref={pdfSplitRef}
          className="lib-pdf-split"
          style={{ ['--pdf-split' as string]: `${(pdfSplitRatio * 100).toFixed(2)}%` }}
        >
          <div className="lib-pdf-reader-pane">
            <Suspense fallback={<div className="web-reader-state">Loading PDF reader…</div>}>
              <LazyWebPdfReader
                bytes={pdfBytes}
                title={detail.title}
                highlights={detail.highlights}
                targetPage={targetPage}
                onAction={(action) => void handleReaderAction(action)}
                onCollapse={() => setReaderOpen(false)}
              />
            </Suspense>
          </div>
          <div
            className={`lib-resizer is-pdf-resizer${resizingPdf ? ' is-dragging' : ''}`}
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize PDF reader and study panel"
            title="Drag to resize panes (double-click to reset)"
            onPointerDown={startPdfResize}
            onDoubleClick={() => {
              setPdfSplitRatio(DEFAULT_PDF_SPLIT);
              try {
                localStorage.setItem(PDF_SPLIT_KEY, String(DEFAULT_PDF_SPLIT));
              } catch { /* ignore */ }
            }}
          />
          <div className="lib-pdf-work-pane">{workspaceBody}</div>
        </div>
      ) : (
        workspaceBody
      )}
      <UpgradeModal error={billingError} onClose={() => setBillingError(null)} />
    </div>
  );
}
