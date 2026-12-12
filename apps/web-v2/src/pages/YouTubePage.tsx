import { SummaryStart } from '../components/SummaryStart';
import { t } from '../i18n';
import { itemChars } from '../lib/credits';
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { StudyPanel, type AskRequest, type NoteDraft, type PanelTab, type SummaryState } from '../components/StudyPanel';
import { ExportDialog } from '../components/ExportDialog';
import { RecentItems } from '../components/RecentItems';
import { PAINT, SelectionMenu, type HighlightColor } from '../components/SelectionMenu';
import { IconArrowRight, IconBoard, IconCards, IconChat, IconDownload, IconHighlight, IconPen, IconQuiz, IconRefresh, IconSlides, IconSummary, YtMark } from '../components/icons';
import { ErrorNote, Skeleton, toast } from '../components/ui';
import {
  ApiError, createHighlight, createNote, draftVideoNote, formatSeconds, getItem, getPreferences, loadTranscript, streamVideoSummary, youtubeId,
  type Highlight, type ItemDetail, type Note, type Preferences, type Segment,
} from '../lib/api';
import { Link, useRouter } from '../lib/router';
import { useYouTubePlayer } from '../lib/youtube-player';

export function YouTubePage({ videoId }: { videoId?: string }) {
  if (!videoId) return <YouTubeStart />;
  return <YouTubeWorkspace videoId={videoId} />;
}

function YouTubeStart() {
  const { navigate } = useRouter();
  const [link, setLink] = useState('');
  const [error, setError] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const id = youtubeId(link);
    if (id) navigate(`/youtube/${id}`);
    else setError(link.trim() ? t('That doesn’t look like a YouTube link.') : t('Paste a YouTube link first.'));
  };
  return (
    <main className="main glow-tr">
      <div className="start-card" style={{ minHeight: '100vh' }}>
        <YtMark size={56} />
        <h1 className="page-title">{t("Study any YouTube video")}</h1>
        <p className="page-lede">{t("Paste a link. You get the transcript, a summary with clickable timestamps, notes pinned to moments, and a chat about the video.")}</p>
        <form className="omnibox" onSubmit={submit}>
          <label htmlFor="yt-link" className="sr-only">{t("YouTube link")}</label>
          <input id="yt-link" type="text" inputMode="url" autoComplete="off" autoFocus placeholder="https://youtube.com/watch?v=…" value={link} onChange={(e) => { setLink(e.target.value); setError(''); }} style={{ paddingLeft: 14 }} />
          <button className="go-btn" type="submit" aria-label={t("Open video")}><IconArrowRight size={20} /></button>
        </form>
        {error && <div className="alert" role="alert">{error}</div>}
        <RecentItems kind="youtube" />
      </div>
    </main>
  );
}

type Sel = { text: string; x: number; y: number; bottom: number; start: number; end: number };

/**
 * Marks a line's highlighted parts. A highlight inside one line marks its own words; one that
 * spans lines (its words are in no single line) marks every line in its time range.
 */
function markLine(text: string, start: number, end: number, highlights: Highlight[], spanning: Set<string>): ReactNode {
  for (const h of highlights) {
    const exact = h.selected_text.trim();
    if (!spanning.has(h.id)) {
      const i = exact ? text.indexOf(exact) : -1;
      if (i >= 0) return <>{text.slice(0, i)}<mark style={{ background: PAINT[h.color] ?? PAINT.yellow }}>{exact}</mark>{text.slice(i + exact.length)}</>;
      continue;
    }
    const hs = Number(h.anchor_data?.start_seconds);
    const he = Number(h.anchor_data?.end_seconds);
    if (Number.isFinite(hs) && Number.isFinite(he) && start >= hs && start < he && end > hs) return <mark style={{ background: PAINT[h.color] ?? PAINT.yellow }}>{text}</mark>;
  }
  return text;
}

function YouTubeWorkspace({ videoId }: { videoId: string }) {
  const { navigate } = useRouter();
  const player = useYouTubePlayer(videoId);
  const [prefs, setPrefs] = useState<Preferences | null>(null);
  const [title, setTitle] = useState('');
  const [segments, setSegments] = useState<Segment[]>([]);
  const [txState, setTxState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [txError, setTxError] = useState<unknown>(null);
  const [item, setItem] = useState<ItemDetail | null>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const [highlights, setHighlights] = useState<Highlight[]>([]);
  const [tab, setTab] = useState<PanelTab>(() => linkedTab() ?? 'summary');
  const [summary, setSummary] = useState<SummaryState>({ text: '', busy: false, stage: '', error: null });
  const [query, setQuery] = useState('');
  const [follow, setFollow] = useState(true);
  const [sel, setSel] = useState<Sel | null>(null);
  const [ask, setAsk] = useState<AskRequest>(null);
  const [noteDraft, setNoteDraft] = useState<NoteDraft>(null);
  const [error, setError] = useState<unknown>(null);
  const [exporting, setExporting] = useState(false);
  const started = useRef(false);
  const txBody = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const ctrl = new AbortController();
    (async () => {
      try {
        const p = await getPreferences().catch(() => null);
        setPrefs(p);
        if (p && !linkedTab() && ['summary', 'notes', 'chat'].includes(p.default_tab)) setTab(p.default_tab as PanelTab);
        const tx = await loadTranscript(videoId, ctrl.signal);
        setTitle(tx.title);
        setSegments(tx.segments);
        setTxState('ready');
        const detail = await getItem('youtube', videoId);
        setItem(detail);
        setNotes(detail.notes);
        setHighlights(detail.highlights);
        // A saved summary shows at once; a new one waits for a click, since it uses credits.
        if (detail.summary?.text && !started.current) setSummary((s) => ({ ...s, text: detail.summary!.text }));
      } catch (cause) {
        if (cause instanceof DOMException && cause.name === 'AbortError') return;
        setTxError(cause);
        setTxState('error');
      }
    })();
    return () => ctrl.abort();
  }, [videoId]);

  const summarize = async (force: boolean, type?: Preferences['video_summary_type']) => {
    if (!item) return;
    started.current = true;
    setTab('summary');
    setSummary({ text: '', busy: true, stage: 'Reading the transcript…', error: null });
    try {
      await streamVideoSummary(
        { videoId, title, type: type ?? prefs?.video_summary_type ?? 'detailed', force },
        { onDelta: (d) => setSummary((s) => ({ ...s, text: s.text + d })), onStage: (m) => setSummary((s) => ({ ...s, stage: m })) },
      );
      setSummary((s) => ({ ...s, busy: false }));
    } catch (cause) {
      setSummary((s) => ({ ...s, busy: false, error: cause }));
    }
  };

  const activeIndex = useMemo(() => {
    let idx = -1;
    for (let i = 0; i < segments.length; i++) {
      if (segments[i]!.start_seconds <= player.time + 0.25) idx = i;
      else break;
    }
    return idx;
  }, [segments, player.time]);

  const spanning = useMemo(() => new Set(highlights.filter((h) => {
    const exact = h.selected_text.trim();
    return exact && !segments.some((seg) => seg.text.includes(exact));
  }).map((h) => h.id)), [highlights, segments]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return segments.map((s, i) => ({ s, i })).filter(({ s }) => !q || s.text.toLowerCase().includes(q));
  }, [segments, query]);

  useEffect(() => {
    if (!follow || query || activeIndex < 0 || sel) return;
    const el = txBody.current?.querySelector<HTMLElement>(`[data-i="${activeIndex}"]`);
    if (el && txBody.current) txBody.current.scrollTo({ top: el.offsetTop - txBody.current.clientHeight / 3, behavior: 'smooth' });
  }, [activeIndex, follow, query, sel]);

  // Selecting words in the transcript opens a small toolbar; it knows the moment they were said.
  useEffect(() => {
    const lineOf = (node: Node | null) => (node instanceof Element ? node : node?.parentElement)?.closest<HTMLElement>('[data-i]') ?? null;
    const onUp = () => {
      const s = window.getSelection();
      const text = s?.toString().replace(/\s+/g, ' ').trim() ?? '';
      if (!s || !text || !txBody.current?.contains(s.anchorNode)) { setSel(null); return; }
      const a = lineOf(s.anchorNode);
      const b = lineOf(s.focusNode);
      const ia = Number(a?.dataset.i ?? 0);
      const ib = Number(b?.dataset.i ?? ia);
      const first = Math.min(ia, ib);
      const last = Math.max(ia, ib);
      const start = segments[first]?.start_seconds ?? 0;
      const end = segments[last + 1]?.start_seconds ?? (segments[last]?.start_seconds ?? start) + 10;
      const r = s.getRangeAt(0).getBoundingClientRect();
      setSel({ text, x: r.left + r.width / 2, y: r.top, bottom: r.bottom, start, end });
    };
    document.addEventListener('mouseup', onUp);
    document.addEventListener('keyup', onUp);
    return () => { document.removeEventListener('mouseup', onUp); document.removeEventListener('keyup', onUp); };
  }, [segments]);

  const clearSelection = () => { setSel(null); window.getSelection()?.removeAllRanges(); };
  const quoteFor = (t: string) => (t.length > 600 ? `${t.slice(0, 600)}…` : t);

  const onSelection = async (kind: 'ask' | 'explain' | 'highlight' | 'note', color: HighlightColor = 'yellow') => {
    if (!sel || !item) return;
    const s = sel;
    clearSelection();
    if (kind === 'ask' || kind === 'explain') {
      setTab('chat');
      const text = kind === 'explain'
        ? t('Explain this part simply (at {time}):\n\n“{text}”', { time: formatSeconds(s.start), text: quoteFor(s.text) })
        : t('About this part (at {time}): “{text}”\n\nWhat does it mean, and why does it matter here?', { time: formatSeconds(s.start), text: quoteFor(s.text) });
      setAsk({ id: Date.now(), text });
    } else if (kind === 'note') {
      setTab('notes');
      setNoteDraft({ id: Date.now(), quote: s.text, at: s.start });
    } else {
      try {
        const h = await createHighlight(item.id, s.text, { start_seconds: String(s.start), end_seconds: String(s.end) }, color);
        setHighlights((list) => [h, ...list]);
        toast('Highlighted.');
      } catch (cause) {
        setError(cause);
      }
    }
  };

  const askAbout = (text: string, at: number | null) => {
    setTab('chat');
    setAsk({ id: Date.now(), text: at !== null ? t('About this part (at {time}): “{text}”\n\nWhat does it mean, and why does it matter here?', { time: formatSeconds(at), text: quoteFor(text) }) : t('About this part: “{text}”\n\nWhat does it mean, and why does it matter here?', { text: quoteFor(text) }) });
  };
  const noteAbout = (text: string, at: number | null) => {
    setTab('notes');
    setNoteDraft({ id: Date.now(), quote: text, at });
  };

  const aiNote = async () => {
    if (!item) return;
    const at = Math.floor(player.current());
    const draft = await draftVideoNote(item.id, at);
    const note = await createNote(item.id, { body: draft.body, start_seconds: at, source_text: draft.source_text ?? null });
    setNotes((n) => [note, ...n]);
  };

  const types: { id: Preferences['video_summary_type']; label: string }[] = [{ id: 'quick', label: t('Quick') }, { id: 'detailed', label: t('Detailed') }, { id: 'transcript', label: t('By section') }];
  const tool = (label: string, icon: ReactNode, onClick: () => void, on = false) => (
    <button type="button" className={`chip${on ? ' on' : ''}`} onClick={onClick} disabled={!item} title={label} aria-label={label}>{icon}<span className="lbl">{label}</span></button>
  );

  return (
    <main className="main glow-tr workspace">
      <div className="crumbs">
        <Link to="/youtube">{t("YouTube")}</Link><span style={{ color: 'var(--muted-2)' }}>/</span>
        <h1 title={title}>{title || t('Loading…')}</h1>
      </div>
      <div className="toolbar" role="toolbar" aria-label={t("Study tools")}>
        {tool(t('Summarize'), <IconSummary size={16} />, () => { if (summary.text || summary.busy) setTab('summary'); else void summarize(false); }, tab === 'summary')}
        {tool(t('Take a note'), <IconPen size={16} />, () => { setTab('notes'); setNoteDraft(null); window.setTimeout(() => document.getElementById('note-input')?.focus(), 30); }, tab === 'notes')}
        {tool(t('Highlights'), <IconHighlight size={16} />, () => setTab('highlights'), tab === 'highlights')}
        {tool(t('Ask'), <IconChat size={16} />, () => { setTab('chat'); window.setTimeout(() => document.getElementById('chat-input')?.focus(), 30); }, tab === 'chat')}
        {tool(t('Quiz'), <IconQuiz size={16} />, () => setTab('quiz'), tab === 'quiz')}
        {tool(t('Flashcards'), <IconCards size={16} />, () => setTab('cards'), tab === 'cards')}
        <button className="btn" style={{ marginLeft: 'auto' }} disabled={!item} onClick={() => setExporting(true)}><IconDownload size={16} />{t("Export")}</button>
        <button className="btn" disabled={!item} onClick={() => item && navigate(`/board?content=${item.id}`)}><IconBoard size={16} />{t("Whiteboard")}</button>
        <button className="btn primary" disabled={!item} onClick={() => item && navigate(`/slides?content=${item.id}`)}><IconSlides size={16} />{t("Make slides")}</button>
      </div>
      <div className="ws">
        <div className="ws-left">
          <div className="player"><div ref={player.hostRef} /></div>
          {player.error && <div className="alert">{player.error}</div>}
          <ErrorNote error={error} />
          <section className="transcript" aria-label={t("Transcript")}>
            <div className="panel-head">
              <b>{t("Transcript")}</b>
              <span className="hint">{t("Select words to ask, highlight or note")}</span>
              <div className="end">
                <label className="sr-only" htmlFor="tx-q">{t("Search the transcript")}</label>
                <input id="tx-q" className="tx-search" placeholder={t("Search…")} value={query} onChange={(e) => setQuery(e.target.value)} />
                <button className={`chip sm${follow ? ' on' : ''}`} onClick={() => setFollow(!follow)} aria-pressed={follow}>{t("Follow")}</button>
              </div>
            </div>
            <div className="tx-body" ref={txBody}>
              {txState === 'loading' && <div style={{ padding: 12 }}><Skeleton shape="rows" count={7} label={t('Loading the transcript…')} /></div>}
              {txState === 'error' && <div style={{ padding: 12 }}><ErrorNote error={txError instanceof ApiError || txError instanceof Error ? txError : new Error(t('Could not load the transcript.'))} /></div>}
              {txState === 'ready' && filtered.length === 0 && <div className="empty"><p>{query ? t('Nothing matches that search.') : t('This video has no transcript.')}</p></div>}
              {filtered.map(({ s, i }) => (
                <div key={i} data-i={i} className={`tx-line${i === activeIndex ? ' now' : ''}`}>
                  <button type="button" className="tx-time" onClick={() => player.seek(s.start_seconds)} title={t("Play from here")}>{formatSeconds(s.start_seconds)}</button>
                  <span className="tx-text">{markLine(s.text, s.start_seconds, segments[i + 1]?.start_seconds ?? s.start_seconds + 10, highlights, spanning)}</span>
                </div>
              ))}
            </div>
          </section>
        </div>
        <StudyPanel
          item={item}
          tab={tab}
          onTab={setTab}
          sourceWord="video"
          onSeek={player.seek}
          notes={notes}
          onNotes={setNotes}
          noteAnchor={() => player.current()}
          onAiNote={aiNote}
          onDraftAbout={async (text, at) => {
            if (!item) return '';
            const clip = text.length > 1500 ? `${text.slice(0, 1500)}…` : text;
            const r = await draftVideoNote(item.id, Math.floor(at ?? player.current()), `Write the note about this exact passage: “${clip}”`);
            return r.body;
          }}
          ask={ask}
          onMakeSlides={() => item && navigate(`/slides?content=${item.id}`)}
          onMakeBoard={() => item && navigate(`/board?content=${item.id}`)}
          noteDraft={noteDraft}
          highlights={highlights}
          onHighlights={setHighlights}
          onAskAbout={askAbout}
          onNoteAbout={noteAbout}
          summary={summary}
          summaryTools={!summary.busy && (
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <div className="chips tight">{types.map((t) => <button key={t.id} className="chip sm" onClick={() => void summarize(true, t.id)}>{t.label}</button>)}</div>
              <button className="icon-btn sm" title={t("Write it again")} aria-label={t("Write the summary again")} onClick={() => void summarize(true)}><IconRefresh size={15} /></button>
            </div>
          )}
          summaryEmpty={!item ? <Skeleton shape="text" count={4} /> : (
            <SummaryStart
              title={t("Summarize this video")}
              text={t("Key points with timestamps you can click to jump in the video.")}
              styles={[
                { id: 'quick', label: t('Quick'), hint: t('A short overview in a few points') },
                { id: 'detailed', label: t('Detailed'), hint: t('Every key point, with timestamps') },
                { id: 'transcript', label: t('By section'), hint: t('Section by section, in the video’s order') },
              ]}
              initial={prefs?.video_summary_type ?? 'detailed'}
              chars={itemChars(item)}
              onStart={(style) => void summarize(false, style)}
            />
          )}
        />
      </div>
      {exporting && item && <ExportDialog item={item} title={title} summary={summary.text} notes={notes} highlights={highlights} transcript={segments} onClose={() => setExporting(false)} />}
      {sel && (
        <SelectionMenu
          x={sel.x} y={sel.y} bottom={sel.bottom}
          label={t('At {time}', { time: formatSeconds(sel.start) })}
          onAsk={() => void onSelection('ask')}
          onExplain={() => void onSelection('explain')}
          onNote={() => void onSelection('note')}
          onHighlight={(c) => void onSelection('highlight', c)}
        />
      )}
    </main>
  );
}

/** `?tab=cards` or `?tab=quiz` (from the Flashcards and Quizzes pages) opens that tab first. */
function linkedTab(): PanelTab | null {
  const tab = new URLSearchParams(window.location.search).get('tab');
  return tab === 'cards' || tab === 'quiz' ? tab : null;
}
