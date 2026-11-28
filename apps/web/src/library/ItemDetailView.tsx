import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  ArrowLeft,
  Check,
  Copy,
  Download,
  ExternalLink,
  Pencil,
  Play,
  Plus,
  Search,
  Send,
  Trash2,
} from 'lucide-react';
import {
  buildExportDocuments,
  createNote,
  deleteHighlight,
  deleteLibraryItem,
  deleteNote,
  downloadLibraryExport,
  exportToNotion,
  formatSeconds,
  getConversation,
  getLibraryItem,
  streamChatMessage,
  updateNote,
} from './library.api';
import type {
  ChatMessage,
  LibraryItemDetail,
  LibraryItemSummary,
  LibraryNote,
  SourceType,
} from './library.types';
import { MarkdownView, containsArabic } from './markdown';
import { SummaryBrief } from './SummaryBrief';
import brandMark from '../../../../assets/n_icon_withoutbackground.png';

type DetailTab = 'Summary' | 'Highlights' | 'Transcript' | 'Notes' | 'Chat';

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

/** An AI draft is a takeaway line with "- " points under it, or one of the older labelled shapes. */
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

export function ItemDetailView({
  token,
  sourceType,
  sourceId,
  onBack,
  onDeleted,
  onCountsChanged,
  userInitial,
  userAvatarUrl,
}: {
  token: string;
  userInitial: string;
  userAvatarUrl?: string;
  sourceType: SourceType;
  sourceId: string;
  onBack: () => void;
  onDeleted: (contentId: string) => void;
  onCountsChanged: (
    contentId: string,
    patch: Partial<Pick<LibraryItemSummary, 'notes_count' | 'highlights_count' | 'conversations_count'>>,
  ) => void;
}) {
  const [detail, setDetail] = useState<LibraryItemDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<DetailTab>('Summary');

  const [copiedHighlightId, setCopiedHighlightId] = useState<string | null>(null);

  const [exportOpen, setExportOpen] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);
  const [exportFeedback, setExportFeedback] = useState<{ kind: 'success' | 'error'; message: string; url?: string } | null>(null);
  const exportMenuRef = useRef<HTMLDivElement>(null);

  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const [noteComposerOpen, setNoteComposerOpen] = useState(false);
  const [newNoteBody, setNewNoteBody] = useState('');
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [editingNoteBody, setEditingNoteBody] = useState('');
  const [noteBusy, setNoteBusy] = useState(false);
  const [noteError, setNoteError] = useState('');

  const [transcriptQuery, setTranscriptQuery] = useState('');

  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [chatLoading, setChatLoading] = useState(false);
  const [chatPrompt, setChatPrompt] = useState('');
  const [chatBusy, setChatBusy] = useState(false);
  const [chatError, setChatError] = useState('');
  const loadedConversationRef = useRef<string | null>(null);
  const chatBottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    setDetail(null);
    setTab('Summary');
    setConfirmDelete(false);
    setExportOpen(false);
    setExportFeedback(null);
    setNoteComposerOpen(false);
    setEditingNoteId(null);
    setTranscriptQuery('');
    setMessages([]);
    setChatError('');
    loadedConversationRef.current = null;

    void getLibraryItem(token, sourceType, sourceId)
      .then((loaded) => {
        if (!active) return;
        setDetail(loaded);
        setActiveConversationId(loaded.conversations[0]?.id ?? null);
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
        <button type="button" className="lib-back-mobile" onClick={onBack}>
          <ArrowLeft size={15} />
          <span>Back to Library</span>
        </button>
        <div className="inline-error" role="alert">{error || 'Item not found.'}</div>
      </div>
    );
  }

  const youtubeVideoId = detail.source_type === 'youtube' ? detail.source_id : null;
  const tabs: DetailTab[] = detail.source_type === 'youtube'
    ? ['Summary', 'Transcript', 'Notes', 'Chat']
    : ['Summary', 'Highlights', 'Notes', 'Chat'];

  const hasExportableContent = buildExportDocuments(detail).length > 0;
  const segments = detail.transcript?.segments ?? [];
  const filteredSegments = transcriptQuery.trim()
    ? segments.filter((seg) => seg.text.toLowerCase().includes(transcriptQuery.trim().toLowerCase()))
    : segments;

  const userAvatar = userAvatarUrl
    ? <img src={userAvatarUrl} alt="" referrerPolicy="no-referrer" />
    : userInitial;

  async function handleNotionExport() {
    if (!detail || exportBusy) return;
    setExportBusy(true);
    setExportFeedback(null);
    setExportOpen(false);
    try {
      const result = await exportToNotion(token, detail);
      setExportFeedback({ kind: 'success', message: 'Exported to Notion.', url: result.page_url });
    } catch (cause) {
      setExportFeedback({
        kind: 'error',
        message: cause instanceof Error ? cause.message : 'Could not export to Notion.',
      });
    } finally {
      setExportBusy(false);
    }
  }

  async function handleDeleteItem() {
    if (!detail || deleteBusy) return;
    setDeleteBusy(true);
    try {
      await deleteLibraryItem(token, detail.id);
      onDeleted(detail.id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not delete item.');
      setDeleteBusy(false);
      setConfirmDelete(false);
    }
  }

  async function handleCreateNote(event: FormEvent) {
    event.preventDefault();
    if (!detail || !newNoteBody.trim() || noteBusy) return;
    setNoteBusy(true);
    setNoteError('');
    try {
      const created = await createNote(token, detail.id, newNoteBody.trim());
      const nextNotes = [...detail.notes, created];
      setDetail({ ...detail, notes: nextNotes });
      onCountsChanged(detail.id, { notes_count: nextNotes.length });
      setNewNoteBody('');
      setNoteComposerOpen(false);
    } catch (cause) {
      setNoteError(cause instanceof Error ? cause.message : 'Could not save note.');
    } finally {
      setNoteBusy(false);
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
      setNoteError(cause instanceof Error ? cause.message : 'Could not update note.');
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
    } catch (cause) {
      setDetail({ ...detail, notes: prev });
      onCountsChanged(detail.id, { notes_count: prev.length });
      setNoteError(cause instanceof Error ? cause.message : 'Could not delete note.');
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
    } catch {
      setDetail({ ...detail, highlights: prev });
      onCountsChanged(detail.id, { highlights_count: prev.length });
    }
  }

  async function handleSendChat(event: FormEvent) {
    event.preventDefault();
    const prompt = chatPrompt.trim();
    if (!detail || !prompt || chatBusy) return;
    setChatError('');
    setChatPrompt('');
    setChatBusy(true);
    setMessages((rows) => [...rows, { role: 'user', body: prompt }]);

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
        { contentId: detail.id, conversationId: activeConversationId, body: prompt },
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
    } catch (cause) {
      setChatError(cause instanceof Error ? cause.message : 'Chat is temporarily unavailable.');
    } finally {
      setChatBusy(false);
    }
  }

  return (
    <div className="lib-detail">
      <div className="lib-detail-top">
        <button type="button" className="lib-back" onClick={onBack}>
          <ArrowLeft size={15} />
          <span>Library</span>
        </button>

        <div className="lib-detail-actions">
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
              Open in Notion <ExternalLink size={12} />
            </a>
          )}
          {exportFeedback.kind === 'error' && exportFeedback.message.toLowerCase().includes('notion') && (
            <a href="/account/preferences#integrations">Connect Notion</a>
          )}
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

      <div className="lib-tab-body">
        {tab === 'Summary' && (
          <div className="lib-summary-pane">
            {detail.summary?.text ? (
              <SummaryBrief
                key={detail.id}
                kind="source"
                label={`${detail.source_type === 'youtube' ? 'Video' : detail.source_type === 'pdf' ? 'PDF' : 'Page'} brief`}
                text={detail.summary.text}
                youtubeVideoId={youtubeVideoId}
              />
            ) : (
              <div className="lib-empty-section">
                <h3>No <mark>summary</mark> yet</h3>
                <p>Open this source in the Noetix Chrome extension to generate a summary.</p>
              </div>
            )}

            {detail.selection_summaries.map((item) => (
              <SummaryBrief
                key={item.id}
                kind="passage"
                label="Passage brief"
                passage={item.selected_text}
                text={item.text}
                youtubeVideoId={youtubeVideoId}
              />
            ))}
          </div>
        )}

        {tab === 'Highlights' && (
          <div className="lib-highlights-pane">
            {detail.highlights.length === 0 ? (
              <div className="lib-empty-section">
                <h3>No <mark>highlights</mark> yet</h3>
                <p>Highlight passages in Chrome or the Noetix PDF Reader to collect them here.</p>
              </div>
            ) : (
              <div className="lib-highlight-list">
                <div className="lib-section-bar">
                  <h3>Highlights <small>{detail.highlights.length}</small></h3>
                </div>
                {detail.highlights.map((item) => (
                  <article key={item.id} className={`lib-highlight-card ${item.color}`}>
                    <p dir="auto">
                      <mark>{item.selected_text}</mark>
                    </p>
                    <div className="lib-highlight-foot">
                      <span>{formatShortDate(item.created_at)}</span>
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
                  </article>
                ))}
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
                <textarea
                  dir="auto"
                  rows={4}
                  placeholder="Write a note about this item…"
                  value={newNoteBody}
                  onChange={(e) => setNewNoteBody(e.target.value)}
                  disabled={noteBusy}
                />
                <div className="lib-note-composer-actions">
                  <button
                    type="button"
                    className="button button-light lib-btn-sm"
                    onClick={() => {
                      setNoteComposerOpen(false);
                      setNewNoteBody('');
                    }}
                    disabled={noteBusy}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="button button-primary lib-btn-sm"
                    disabled={noteBusy || !newNoteBody.trim()}
                  >
                    {noteBusy ? 'Saving…' : 'Save note'}
                  </button>
                </div>
              </form>
            )}

            {detail.notes.length === 0 && !noteComposerOpen ? (
              <div className="lib-empty-section">
                <h3>No <mark>notes</mark> yet</h3>
                <p>Add a personal note above or capture notes from the Noetix extension.</p>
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
                        <MarkdownView text={note.body} youtubeVideoId={youtubeVideoId} />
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
                    <p dir="auto">{seg.text}</p>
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
                  <p>Answers stay grounded in what you saved.</p>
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
                          <MarkdownView text={msg.body} youtubeVideoId={youtubeVideoId} />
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
    </div>
  );
}
