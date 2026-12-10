import { useEffect, useRef, useState, type FormEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { CostTag } from '../../features/credits/components/Credits';
import { itemChars } from '../../features/credits/services/credits.store';
import { FlashcardsTab } from '../../features/flashcards/components/FlashcardsTab';
import { QuizTab } from '../../features/quizzes/components/QuizTab';
import { SlidesTab } from '../../features/slides/components/SlidesTab';
import {
  createNote,
  deleteHighlight,
  deleteNote,
  formatSeconds,
  getConversation,
  streamChat,
  type Highlight,
  type ItemDetail,
  type Note,
} from '../api/api';
import { t } from '../i18n';
import { getKv, setKv } from '../storage/sync-kv';
import { LogoMark } from '../ui/Logo';
import { Markdown } from '../ui/Markdown';
import { PAINT, SWATCH } from '../ui/SelectionMenu';
import {
  IconArrowRight,
  IconArrowUp,
  IconCards,
  IconChat,
  IconCheck,
  IconCopy,
  IconHighlight,
  IconPen,
  IconPlay,
  IconQuiz,
  IconSlides,
  IconStar,
  IconSummary,
  IconTrash,
  IconX,
} from '../ui/icons';
import { ErrorNote, Skeleton, Stage } from '../ui/ui';
import { ModelBar } from './ModelBar';

export type PanelTab = 'summary' | 'notes' | 'highlights' | 'chat' | 'slides' | 'quiz' | 'cards';

const getTabs = (): { id: PanelTab; label: string }[] => [
  { id: 'summary', label: t('Summary') },
  { id: 'notes', label: t('Notes') },
  { id: 'highlights', label: t('Highlights') },
  { id: 'chat', label: t('Chat') },
  { id: 'slides', label: t('Slides') },
  { id: 'quiz', label: t('Quiz') },
  { id: 'cards', label: t('Cards') },
];

export interface SummaryState {
  text: string;
  busy: boolean;
  stage: string;
  error: unknown;
}
export type AskRequest = { id: number; text: string } | null;
export type NoteDraft = { id: number; quote: string; at: number | null } | null;

type Props = {
  item: ItemDetail | null;
  tab: PanelTab;
  onTab: (t: PanelTab) => void;
  summary: SummaryState;
  summaryEmpty: ReactNode;
  summaryTools?: ReactNode;
  onSeek?: (seconds: number) => void;
  onJumpPage?: (page: number) => void;
  notes: Note[];
  onNotes: (notes: Note[]) => void;
  onAiNote?: () => Promise<void>;
  onDraftAbout?: (text: string, at: number | null) => Promise<string>;
  noteAnchor?: () => number | null;
  ask?: AskRequest;
  onMakeSlides?: () => void;
  slidesMakeTrigger?: number;
  noteDraft?: NoteDraft;
  highlights: Highlight[];
  onHighlights: (h: Highlight[]) => void;
  onShowHighlight?: (h: Highlight) => void;
  onAskAbout?: (text: string, at: number | null) => void;
  onNoteAbout?: (text: string, at: number | null) => void;
  sourceWord: 'video' | 'pdf' | 'webpage';
  /** True inside the browser sidepanel (full width, no drag-resizer); false in reader.html. */
  embedded?: boolean;
};

const WIDTH_KEY = 'noetix.v2.panelWidth';
const MIN_W = 320;
const maxW = () => Math.max(MIN_W, Math.min(900, Math.round((typeof window !== 'undefined' ? window.innerWidth : 1200) * 0.62)));

function usePanelWidth(enabled: boolean) {
  const [width, setWidth] = useState(() => Number(getKv(WIDTH_KEY)) || 420);
  const set = (w: number) => {
    const next = Math.min(Math.max(Math.round(w), MIN_W), maxW());
    setWidth(next);
    setKv(WIDTH_KEY, String(next));
  };
  useEffect(() => {
    if (!enabled) return;
    const fit = () => setWidth((w) => Math.min(Math.max(w, MIN_W), maxW()));
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [enabled]);
  const start = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = width;
    const sign = document.documentElement.dir === 'rtl' ? -1 : 1;
    const move = (ev: PointerEvent) => set(startW + sign * (startX - ev.clientX));
    const up = () => {
      document.body.classList.remove('resizing');
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    document.body.classList.add('resizing');
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  return { width, set, start };
}

export function StudyPanel(p: Props) {
  const embedded = Boolean(p.embedded);
  const panel = usePanelWidth(!embedded);
  const tabs = getTabs();
  const handleMakeSlides =
    p.onMakeSlides ??
    (() => {
      p.onTab('slides');
    });

  return (
    <aside
      className="ws-right"
      aria-label={t('Study tools')}
      style={embedded ? undefined : ({ ['--pw' as string]: `${panel.width}px` } as React.CSSProperties)}
    >
      {!embedded && (
        <div
          className="resizer"
          role="separator"
          aria-orientation="vertical"
          aria-label={t('Resize the study panel (drag, or use the arrow keys)')}
          aria-valuenow={panel.width}
          tabIndex={0}
          onPointerDown={panel.start}
          onDoubleClick={() => panel.set(420)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowLeft') panel.set(panel.width + 40);
            else if (e.key === 'ArrowRight') panel.set(panel.width - 40);
          }}
          title={t('Drag to resize · double-click to reset')}
        >
          <span />
        </div>
      )}
      <div className="seg tabs3" role="tablist">
        {tabs.map((itemTab) => (
          <button key={itemTab.id} type="button" role="tab" aria-selected={p.tab === itemTab.id} onClick={(e) => { p.onTab(itemTab.id); e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' }); }}>
            {itemTab.label}
          </button>
        ))}
      </div>
      <ModelBar />
      {p.tab === 'summary' && <SummaryTab {...p} onMakeSlides={handleMakeSlides} />}
      {p.tab === 'notes' && <NotesTab {...p} />}
      {p.tab === 'highlights' && <HighlightsTab {...p} />}
      <div style={{ display: p.tab === 'chat' ? 'contents' : 'none' }}>
        {p.item ? (
          <ChatTab
            key={p.item.id}
            item={p.item}
            onSeek={p.onSeek}
            onJumpPage={p.onJumpPage}
            sourceWord={p.sourceWord}
            ask={p.ask ?? null}
            visible={p.tab === 'chat'}
          />
        ) : (
          p.tab === 'chat' && (
            <div className="panel-body">
              <Skeleton shape="chat" />
            </div>
          )
        )}
      </div>
      {p.tab === 'slides' && (
        <SlidesTab item={p.item} sourceWord={p.sourceWord} onSeek={p.onSeek} makeTrigger={p.slidesMakeTrigger} />
      )}
      {p.tab === 'quiz' && <QuizTab item={p.item} sourceWord={p.sourceWord} onSeek={p.onSeek} onJumpPage={p.onJumpPage} />}
      {p.tab === 'cards' && <FlashcardsTab item={p.item} sourceWord={p.sourceWord} onSeek={p.onSeek} onJumpPage={p.onJumpPage} />}
    </aside>
  );
}

function splitSections(text: string): { title: string | null; body: string }[] {
  const out: { title: string | null; body: string }[] = [];
  let cur: { title: string | null; lines: string[] } = { title: null, lines: [] };
  let inMath = false;
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!inMath && (trimmed.startsWith('\\[') || trimmed.startsWith('$$'))) {
      inMath = !(trimmed.length > 2 && (trimmed.endsWith('\\]') || trimmed.endsWith('$$')));
    } else if (inMath && (trimmed.endsWith('\\]') || trimmed.endsWith('$$'))) {
      inMath = false;
      cur.lines.push(line);
      continue;
    }
    const h = !inMath && line.match(/^#{1,2}\s+(.+?)\s*#*\s*$/);
    if (h) {
      if (cur.title !== null || cur.lines.some((l) => l.trim())) {
        out.push({ title: cur.title, body: cur.lines.join('\n').trim() });
      }
      cur = { title: h[1]!.replace(/\*\*/g, ''), lines: [] };
    } else {
      cur.lines.push(line);
    }
  }
  if (cur.title !== null || cur.lines.some((l) => l.trim())) {
    out.push({ title: cur.title, body: cur.lines.join('\n').trim() });
  }
  return out;
}

const ACCENTS = ['#1f5ff3', '#8b5cf6', '#0ea5a4', '#f59e0b', '#ec4899', '#22c55e'];
const kindOf = (title: string | null) =>
  !title
    ? 'lead'
    : /overview|big picture|in short|tl;?dr|summary|نظرة|ملخص/i.test(title)
      ? 'lead'
      : /takeaway|key point|remember|lessons?|نقاط|خلاص/i.test(title)
        ? 'keys'
        : /question|quiz|test yourself|review|أسئلة/i.test(title)
          ? 'quiz'
          : 'plain';

function SummaryTab({ summary, summaryEmpty, summaryTools, onSeek, onJumpPage, onTab, onMakeSlides, sourceWord }: Props) {
  const body = useRef<HTMLDivElement>(null);
  const [progress, setProgress] = useState(0);
  const sections = splitSections(summary.text);
  const words = summary.text.split(/\s+/).filter(Boolean).length;
  const minutes = Math.max(1, Math.round(words / 220));
  const onScroll = () => {
    const el = body.current;
    if (!el) return;
    const max = el.scrollHeight - el.clientHeight;
    setProgress(max > 0 ? Math.min(1, el.scrollTop / max) : 1);
  };
  let n = 0;
  const makeSlidesLabel =
    sourceWord === 'video'
      ? t('Turn this video into slides')
      : sourceWord === 'webpage'
        ? t('Turn this page into slides')
        : t('Turn this PDF into slides');

  return (
    <div className="panel-body sum-body" aria-live="polite" ref={body} onScroll={onScroll}>
      <ErrorNote error={summary.error} />
      {summary.text ? (
        <>
          <div className="sum-progress" aria-hidden="true">
            <span style={{ width: `${Math.round(progress * 100)}%` }} />
          </div>
          <div className="sum-hero">
            <div className="sum-hero-text">
              <span className="sum-eyebrow">{t('Your summary')}</span>
              <span className="sum-stats">
                <span>{t('{n} min read', { n: minutes })}</span>
                <span>{t('{n} sections', { n: sections.filter((x) => x.title).length || 1 })}</span>
                {progress >= 0.97 && !summary.busy && (
                  <span className="sum-done">
                    <IconCheck size={12} />
                    {t('Read')}
                  </span>
                )}
              </span>
            </div>
            {summaryTools}
          </div>
          <div className="doc sum-doc" dir="auto">
            {sections.map((sec, i) => {
              const kind = kindOf(sec.title);
              const num = kind === 'lead' ? null : ++n;
              const accent = ACCENTS[(num ?? 0) % ACCENTS.length];
              return (
                <section key={i} className={`sum-sec ${kind}`} style={{ ['--acc' as string]: accent }}>
                  {sec.title && (
                    <h2 className="sum-sec-title">
                      {num !== null ? (
                        <span className="sum-num">{num}</span>
                      ) : (
                        <span className="sum-num lead">
                          <IconSummary size={14} />
                        </span>
                      )}
                      {sec.title}
                    </h2>
                  )}
                  {sec.body && <Markdown text={sec.body} onSeek={onSeek} onJumpPage={onJumpPage} />}
                </section>
              );
            })}
          </div>
          {summary.busy ? (
            <Stage text={t('Writing…')} />
          ) : (
            <div className="sum-next">
              <div className="sum-next-head">
                <span className="sum-next-badge">✦</span>
                <div>
                  <b>{t('Now make it stick')}</b>
                  <p>{t('Reading is step one. People remember far more when they test themselves.')}</p>
                </div>
              </div>
              <div className="sum-next-grid">
                <button type="button" onClick={() => onTab('chat')}>
                  <IconChat size={16} />
                  <span>
                    <b>{t('Ask a question')}</b>
                    <small>{t('Check what you understood')}</small>
                  </span>
                </button>
                <button type="button" onClick={() => onTab('notes')}>
                  <IconPen size={16} />
                  <span>
                    <b>{t('Write a note')}</b>
                    <small>{t('Put it in your own words')}</small>
                  </span>
                </button>
                <button type="button" onClick={() => onTab('quiz')}>
                  <IconQuiz size={16} />
                  <span>
                    <b>{t('Take a quiz')}</b>
                    <small>{t('Check what you remember')}</small>
                  </span>
                </button>
                <button type="button" onClick={() => onTab('cards')}>
                  <IconCards size={16} />
                  <span>
                    <b>{t('Flashcards')}</b>
                    <small>{t('Review it until it sticks')}</small>
                  </span>
                </button>
                {onMakeSlides && (
                  <button type="button" className="wide" onClick={onMakeSlides}>
                    <IconSlides size={16} />
                    <span>
                      <b>{makeSlidesLabel}</b>
                      <small>{t('A ready deck in a minute')}</small>
                    </span>
                  </button>
                )}
              </div>
            </div>
          )}
        </>
      ) : summary.busy ? (
        <>
          <Stage text={summary.stage || t('Reading…')} />
          {[92, 80, 86, 60].map((w, i) => (
            <div key={i} className="skeleton" style={{ height: 12, width: `${w}%` }} />
          ))}
        </>
      ) : (
        summaryEmpty
      )}
    </div>
  );
}

function HighlightsTab({ highlights, onHighlights, onSeek, onShowHighlight, onAskAbout, onNoteAbout, sourceWord }: Props) {
  const [error, setError] = useState<unknown>(null);
  const timeOf = (h: Highlight) => {
    const raw = h.anchor_data?.start_seconds;
    if (raw === undefined || raw === null || raw === '') return null;
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
  };
  const list = [...highlights].sort((a, b) => {
    const ta = timeOf(a);
    const tb = timeOf(b);
    if (ta !== null && tb !== null) return ta - tb;
    return (b.created_at ?? '').localeCompare(a.created_at ?? '');
  });
  const remove = async (id: string) => {
    const before = highlights;
    onHighlights(highlights.filter((h) => h.id !== id));
    try {
      await deleteHighlight(id);
    } catch (cause) {
      onHighlights(before);
      setError(cause);
    }
  };
  const emptyText =
    sourceWord === 'video'
      ? t('Select words in the transcript and choose “Highlight”. They’re saved here and in your library.')
      : sourceWord === 'webpage'
        ? t('Select words on the page and choose “Highlight”. They’re saved here and in your library.')
        : t('Select words in the PDF and choose “Highlight”. They’re saved here and in your library.');

  return (
    <div className="panel-body">
      <ErrorNote error={error} />
      {list.length === 0 ? (
        <div className="empty" style={{ padding: '28px 8px' }}>
          <span className="note-empty-icon hl-icon">
            <IconHighlight size={22} />
          </span>
          <h3>{t('No highlights yet')}</h3>
          <p>{emptyText}</p>
        </div>
      ) : (
        <>
          <div className="hl-count">{list.length === 1 ? t('1 highlight') : t('{n} highlights', { n: list.length })}</div>
          {list.map((h) => {
            const at = timeOf(h);
            return (
              <article
                key={h.id}
                className="hl-card"
                style={{ ['--hl' as string]: SWATCH[h.color] ?? SWATCH.yellow, ['--hl-paint' as string]: PAINT[h.color] ?? PAINT.yellow }}
              >
                <header className="hl-head">
                  <span className="hl-dot" aria-hidden="true" />
                  {at !== null ? (
                    <button type="button" className="hl-time" onClick={() => onSeek?.(at)} title={t('Jump to this moment')}>
                      <IconPlay size={10} />
                      {formatSeconds(at)}
                    </button>
                  ) : (
                    <span className="hl-kind">{t('Highlight')}</span>
                  )}
                  {h.created_at && (
                    <time dateTime={h.created_at}>
                      {new Date(h.created_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
                    </time>
                  )}
                  <button
                    type="button"
                    className="note-del"
                    onClick={() => void remove(h.id)}
                    aria-label={t('Delete highlight')}
                    title={t('Delete')}
                  >
                    <IconTrash size={14} />
                  </button>
                </header>
                <blockquote className="hl-text" dir="auto">
                  <span>{h.selected_text}</span>
                </blockquote>
                <footer>
                  {at === null && onShowHighlight && (
                    <button type="button" className="hl-act" onClick={() => onShowHighlight(h)}>
                      <IconArrowRight size={13} />
                      {sourceWord === 'webpage' ? t('Show on page') : t('Show in PDF')}
                    </button>
                  )}
                  {onAskAbout && (
                    <button type="button" className="hl-act" onClick={() => onAskAbout(h.selected_text, at)}>
                      <IconChat size={13} />
                      {t('Ask')}
                    </button>
                  )}
                  {onNoteAbout && (
                    <button type="button" className="hl-act" onClick={() => onNoteAbout(h.selected_text, at)}>
                      <IconPen size={13} />
                      {t('Add a note')}
                    </button>
                  )}
                </footer>
              </article>
            );
          })}
        </>
      )}
    </div>
  );
}

function NoteQuote({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <button
      type="button"
      className={`note-quote${open ? ' open' : ''}`}
      onClick={() => setOpen(!open)}
      aria-expanded={open}
      dir="auto"
    >
      <span>{text}</span>
    </button>
  );
}

function NotesTab({ item, notes, onNotes, noteAnchor, onSeek, onJumpPage, onAiNote, onDraftAbout, noteDraft, sourceWord }: Props) {
  const [body, setBody] = useState('');
  const [quote, setQuote] = useState<{ text: string; at: number | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [drafting, setDrafting] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [, tick] = useState(0);
  const box = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!noteDraft) return;
    setQuote({ text: noteDraft.quote, at: noteDraft.at });
    window.setTimeout(() => box.current?.focus(), 30);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noteDraft?.id]);

  useEffect(() => {
    if (!noteAnchor) return;
    const timer = window.setInterval(() => tick((n) => n + 1), 1000);
    return () => window.clearInterval(timer);
  }, [noteAnchor]);

  const at = quote ? quote.at : noteAnchor?.() ?? null;

  const add = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!item || !body.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const note = await createNote(item.id, {
        body: body.trim(),
        start_seconds: at === null ? null : Math.floor(at),
        source_text: quote?.text.slice(0, 2000) ?? null,
      });
      onNotes([note, ...notes]);
      setBody('');
      setQuote(null);
    } catch (cause) {
      setError(cause);
    } finally {
      setBusy(false);
    }
  };
  const remove = async (id: string) => {
    const before = notes;
    onNotes(notes.filter((n) => n.id !== id));
    try {
      await deleteNote(id);
    } catch (cause) {
      onNotes(before);
      setError(cause);
    }
  };
  const ai = async () => {
    if (!onAiNote) return;
    setDrafting(true);
    setError(null);
    try {
      await onAiNote();
    } catch (cause) {
      setError(cause);
    } finally {
      setDrafting(false);
    }
  };
  const draftAbout = async () => {
    if (!onDraftAbout || !quote) return;
    setDrafting(true);
    setError(null);
    try {
      const text = await onDraftAbout(quote.text, quote.at);
      setBody(text);
      window.setTimeout(() => box.current?.focus(), 30);
    } catch (cause) {
      setError(cause);
    } finally {
      setDrafting(false);
    }
  };

  const emptyHint = noteAnchor
    ? t('Write below and it’s pinned to the moment you’re watching. Or select words in the transcript and choose “Note”.')
    : sourceWord === 'webpage'
      ? t('Write below, or select text on the page and choose “Note”.')
      : t('Write below, or select text in the PDF and choose “Add note”.');

  return (
    <>
      <div className="panel-body">
        <ErrorNote error={error} />
        {notes.length === 0 ? (
          <div className="empty" style={{ padding: '28px 8px' }}>
            <span className="note-empty-icon">
              <IconPen size={22} />
            </span>
            <h3>{t('No notes yet')}</h3>
            <p>{emptyHint}</p>
          </div>
        ) : (
          notes.map((n) => (
            <article key={n.id} className="note">
              <div className="note-rail" aria-hidden="true">
                <span />
              </div>
              <div className="note-card">
                <header>
                  {n.start_seconds !== null && n.start_seconds !== undefined ? (
                    <button type="button" className="note-time" onClick={() => onSeek?.(n.start_seconds!)} title={t('Jump to this moment')}>
                      <IconPlay size={11} />
                      {formatSeconds(n.start_seconds)}
                    </button>
                  ) : (
                    <span className="note-time static">
                      <IconPen size={11} />
                      {t('Note')}
                    </span>
                  )}
                  {n.created_at && (
                    <time dateTime={n.created_at}>
                      {new Date(n.created_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
                    </time>
                  )}
                  <button
                    type="button"
                    className="note-del"
                    onClick={() => void remove(n.id)}
                    aria-label={t('Delete note')}
                    title={t('Delete')}
                  >
                    <IconTrash size={14} />
                  </button>
                </header>
                {n.source_text && <NoteQuote text={n.source_text.replace(/^\[\d{1,2}:\d{2}(?::\d{2})?\]\s*/, '')} />}
                <div className="note-body">
                  <Markdown text={n.body} onSeek={onSeek} onJumpPage={onJumpPage} />
                </div>
              </div>
            </article>
          ))
        )}
      </div>
      <form className="composer" onSubmit={add}>
        {quote && (
          <div className="composer-quote">
            <span>{quote.text.length > 160 ? `${quote.text.slice(0, 160)}…` : quote.text}</span>
            <button type="button" onClick={() => setQuote(null)} aria-label={t('Remove the quote')}>
              <IconX size={13} />
            </button>
          </div>
        )}
        <label className="sr-only" htmlFor="note-input">
          {t('New note')}
        </label>
        <textarea
          id="note-input"
          ref={box}
          rows={2}
          dir="auto"
          placeholder={quote ? t('Your note about this…') : t('Write a note…')}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void add();
          }}
          disabled={!item}
        />
        <div className="composer-row">
          {at !== null && (
            <span className="ts" style={{ pointerEvents: 'none' }}>
              {t('at {time}', { time: formatSeconds(at) })}
            </span>
          )}
          {quote && onDraftAbout && (
            <button
              type="button"
              className="ai-btn"
              onClick={() => void draftAbout()}
              disabled={!item || drafting}
              title={t('Noetix writes a note about this passage; you can edit it before saving')}
            >
              {drafting ? <span className="spinner" style={{ width: 12, height: 12 }} /> : <span aria-hidden="true">✦</span>}
              {drafting ? t('Writing…') : body.trim() ? t('Write it again') : t('Write it with AI')}
            </button>
          )}
          {onAiNote && !quote && (
            <button type="button" className="chip sm" onClick={() => void ai()} disabled={!item || drafting}>
              {drafting ? <span className="spinner" style={{ width: 12, height: 12 }} /> : <IconPen size={13} />}
              {t('Write it for me')}
            </button>
          )}
          <button
            className="send"
            type="submit"
            disabled={busy || !body.trim() || !item}
            aria-label={t('Save note')}
            style={{ marginInlineStart: 'auto' }}
          >
            {busy ? <span className="spinner" /> : <IconArrowUp size={18} />}
          </button>
        </div>
      </form>
    </>
  );
}

type Msg = { role: 'user' | 'assistant'; body: string };

function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="msg-copy"
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => {
          setDone(true);
          window.setTimeout(() => setDone(false), 1500);
        });
      }}
    >
      {done ? <IconCheck size={13} /> : <IconCopy size={13} />}
      {done ? t('Copied') : t('Copy')}
    </button>
  );
}

function ChatTab({
  item,
  onSeek,
  onJumpPage,
  sourceWord,
  ask,
  visible,
}: {
  item: ItemDetail;
  onSeek?: (s: number) => void;
  onJumpPage?: (p: number) => void;
  sourceWord: 'video' | 'pdf' | 'webpage';
  ask: AskRequest;
  visible: boolean;
}) {
  const [conversationId, setConversationId] = useState<string | null>(item.conversations[0]?.id ?? null);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const busyRef = useRef(false);
  const convRef = useRef(conversationId);
  convRef.current = conversationId;

  useEffect(() => {
    if (!conversationId) return;
    getConversation(conversationId)
      .then((c) => setMessages((m) => (m.length ? m : c.messages.map((x) => ({ role: x.role, body: x.body })))))
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!visible) return;
    const el = bodyRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    const timer = window.setTimeout(() => {
      el.scrollTop = el.scrollHeight;
    }, 60);
    return () => window.clearTimeout(timer);
  }, [messages, visible]);

  const send = async (text: string) => {
    if (!text.trim() || busyRef.current) return;
    busyRef.current = true;
    setInput('');
    setError(null);
    setBusy(true);
    setMessages((m) => [...m, { role: 'user', body: text.trim() }, { role: 'assistant', body: '' }]);
    try {
      const r = await streamChat({ contentId: item.id, conversationId: convRef.current, body: text.trim() }, (d) =>
        setMessages((m) => {
          const c = m.slice();
          const last = c[c.length - 1]!;
          c[c.length - 1] = { ...last, body: last.body + d };
          return c;
        }),
      );
      setConversationId(r.conversationId);
    } catch (cause) {
      setError(cause);
      setMessages((m) => (m[m.length - 1]?.body ? m : m.slice(0, -1)));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  useEffect(() => {
    if (ask) void send(ask.text);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ask?.id]);

  const ideas =
    sourceWord === 'video'
      ? [t('What are the main points?'), t('Explain the hardest part simply'), t('What should I remember for an exam?')]
      : sourceWord === 'webpage'
        ? [t('What are the main points?'), t('Explain the key terms'), t('What should I remember from this page?')]
        : [t('Summarize chapter by chapter'), t('Explain the key terms'), t('What should I remember for an exam?')];

  const askTitle =
    sourceWord === 'video'
      ? t('Ask about this video')
      : sourceWord === 'webpage'
        ? t('Ask about this page')
        : t('Ask about this PDF');
  const askDesc =
    sourceWord === 'video'
      ? t('Answers come from the video itself, with timestamps you can click.')
      : sourceWord === 'webpage'
        ? t('Answers come straight from the page you’re reading.')
        : t('Answers come from the PDF itself, with page numbers.');
  const askPlaceholder =
    sourceWord === 'video'
      ? t('Ask anything about this video…')
      : sourceWord === 'webpage'
        ? t('Ask anything about this page…')
        : t('Ask anything about this PDF…');

  return (
    <>
      <div className="panel-body" ref={bodyRef} aria-live="polite">
        {messages.length === 0 && (
          <div className="chat-hello">
            <span className="chat-orb" aria-hidden="true">
              <LogoMark size={34} />
            </span>
            <h3>{askTitle}</h3>
            <p>{askDesc}</p>
            <div className="chat-ideas">
              {ideas.map((idea, i) => (
                <button key={idea} type="button" onClick={() => void send(idea)}>
                  <span className="ci-icon">
                    {[<IconSummary key="a" size={15} />, <IconStar key="b" size={15} />, <IconCheck key="c" size={15} />][i]}
                  </span>
                  {idea}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m, i) =>
          m.role === 'user' ? (
            <div key={i} className="msg-user" dir="auto">
              {m.body}
            </div>
          ) : (
            <div key={i} className="msg-ai">
              <span className="msg-avatar" aria-hidden="true">
                <LogoMark size={20} />
              </span>
              <div className="msg-content">
                <div className="msg-name">{t('Noetix')}</div>
                {m.body ? (
                  <Markdown text={m.body} onSeek={onSeek} onJumpPage={onJumpPage} />
                ) : (
                  <div className="typing" aria-label={t('Thinking')}>
                    <i />
                    <i />
                    <i />
                  </div>
                )}
                {m.body && !(busy && i === messages.length - 1) && <CopyButton text={m.body} />}
              </div>
            </div>
          ),
        )}
        <ErrorNote error={error} />
      </div>
      <form
        className="chat-composer"
        onSubmit={(e) => {
          e.preventDefault();
          void send(input);
        }}
      >
        <label className="sr-only" htmlFor="chat-input">
          {t('Ask a question')}
        </label>
        <textarea
          id="chat-input"
          rows={1}
          dir="auto"
          placeholder={askPlaceholder}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send(input);
            }
          }}
        />
        <div className="cc-row">
          <span className="cc-hint">
            {t('Enter to send · Shift+Enter for a new line')}
            <CostTag action="chat" chars={itemChars(item)} />
          </span>
          <button className="send" type="submit" disabled={busy || !input.trim()} aria-label={t('Send')}>
            {busy ? <span className="spinner" /> : <IconArrowUp size={18} />}
          </button>
        </div>
      </form>
    </>
  );
}
