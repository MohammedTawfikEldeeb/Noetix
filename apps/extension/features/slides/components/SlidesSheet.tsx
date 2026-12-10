import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, FileDown, Layers, PencilLine, Play, Plus, Presentation, Trash2, WandSparkles, X } from 'lucide-react';
import {
  LENGTHS, LENGTH_SLIDES, THEMES, THEME_INFO, deckFileName, deckPdfBlob, deckPptxBlob, previewDeck,
  type Deck, type DeckLength, type Slide, type ThemeId,
} from '@noetix/slides';
import { noetixWebBase } from '../../auth/services/web-app';
import { UpgradeNotice } from '../../models/components/UpgradeNotice';
import { fetchPreferences } from '../../preferences/services/preferences.service';
import { errorMessage } from '../../../shared/utils/guards';
import { deleteDeck, getDeck, isDeckLimit, listDecks, setDeckTheme, streamDeck, type DeckSource, type SavedDeck, type SlideSourceKind } from '../services/slides.api';
import { SlideFrame, useWidth } from './SlideFrame';

type View =
  | { kind: 'loading' }
  | { kind: 'picker' }
  | { kind: 'making'; length: DeckLength; stage: string; deck: Deck | null; slides: Slide[] }
  | { kind: 'deck'; saved: SavedDeck; index: number }
  | { kind: 'list' }
  | { kind: 'error'; message: string; cause: unknown };

const LENGTH_LABEL: Record<DeckLength, string> = { short: 'Short', standard: 'Standard', detailed: 'Detailed' };

export interface SlidesSheetProps {
  apiBase: string;
  userId: string;
  /** What the slides are made from. A video is told apart by its id, the rest by their library id. */
  source: { kind: SlideSourceKind; videoId?: string; contentId: string | null; url: string };
  videoTitle: string;
  /** The language the person picked in the panel: the slides are written in it. */
  outputLanguage?: string | null;
  channel?: string | null;
  /** Language of the preview covers (the video title's script). */
  previewLanguage: string;
  /** "make" starts a deck (or asks for a style the first time); "browse" opens the decks. */
  mode: 'make' | 'browse';
  theme: ThemeId | null;
  length: DeckLength;
  onClose: () => void;
  onDecksChanged: (count: number) => void;
  onSeek?: (seconds: number) => void;
}

const deckUrl = (saved: SavedDeck, present = false) =>
  `${noetixWebBase}/library/${saved.sourceType}/${encodeURIComponent(saved.sourceId)}/slides/${encodeURIComponent(saved.id)}${present ? '/present' : ''}`;

function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

function ago(iso: string): string {
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  if (!Number.isFinite(minutes)) return '';
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.round(hours / 24)} d ago`;
}

/**
 * Slides for one video, in the side panel: the style picker (first deck only), the deck
 * building slide by slide, and the finished deck with present, edit, PDF and style switch.
 * Full editing happens in the web Library.
 */
export function SlidesSheet(props: SlidesSheetProps) {
  const { apiBase, userId, source, videoTitle, channel, previewLanguage, mode, onClose, onDecksChanged, onSeek } = props;
  // A video is made into slides by its URL, anything else by its library id.
  const deckSource: DeckSource | null = source.kind === 'youtube' ? { sourceUrl: source.url } : source.contentId ? { contentId: source.contentId } : null;
  const listQuery = source.kind === 'youtube' && source.videoId ? { videoId: source.videoId } : source.contentId ? { contentId: source.contentId } : null;
  const [view, setView] = useState<View>({ kind: 'loading' });
  const [decks, setDecks] = useState<SavedDeck[] | null>(null);
  const [theme, setTheme] = useState<ThemeId>(props.theme ?? 'aurora');
  const [length, setLength] = useState<DeckLength>(props.length);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [styleOpen, setStyleOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const width = useWidth(bodyRef);
  const mounted = useRef(true);
  const autoStarted = useRef(false);
  const onDecksChangedRef = useRef(onDecksChanged);
  onDecksChangedRef.current = onDecksChanged;

  const sample = useMemo(() => previewDeck({ title: videoTitle, channel: channel ?? undefined, language: previewLanguage }), [videoTitle, channel, previewLanguage]);

  // Set true again on mount: React's dev StrictMode runs the cleanup once before the real mount.
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const decksRef = useRef<SavedDeck[]>([]);
  const rememberDecks = (next: SavedDeck[]) => {
    decksRef.current = next;
    if (mounted.current) setDecks(next);
    onDecksChangedRef.current(next.length);
  };

  async function openDeck(id: string) {
    setView({ kind: 'loading' });
    try {
      const saved = await getDeck(apiBase, id);
      if (mounted.current) setView({ kind: 'deck', saved, index: 0 });
    } catch (error) {
      if (mounted.current) setView({ kind: 'error', message: errorMessage(error, 'Could not open these slides.'), cause: error });
    }
  }

  async function make(chosenTheme: ThemeId, chosenLength: DeckLength) {
    setNotice(null);
    setStyleOpen(false);
    setView({ kind: 'making', length: chosenLength, stage: 'Starting…', deck: null, slides: [] });
    try {
      if (!deckSource) throw new Error('Open this in your library first, then make slides.');
      const saved = await streamDeck(apiBase, { ...deckSource, theme: chosenTheme, length: chosenLength, language: props.outputLanguage }, (event) => {
        if (!mounted.current) return;
        setView((current) => {
          if (current.kind !== 'making') return current;
          if (event.type === 'stage') return { ...current, stage: event.message };
          // The next model starts over: what was drawn so far is cleared.
          if (event.type === 'reset') return { ...current, deck: null, slides: [] };
          if (event.type === 'meta') return { ...current, deck: { ...event.deck, theme: chosenTheme } };
          return { ...current, slides: [...current.slides, event.slide] };
        });
      });
      // The deck keeps building after the sheet closes; the topbar badge still learns of it.
      rememberDecks([saved, ...decksRef.current]);
      void fetchPreferences(apiBase, userId, true).catch(() => undefined);
      if (mounted.current) setView({ kind: 'deck', saved, index: 0 });
    } catch (error) {
      if (mounted.current) setView({ kind: 'error', message: errorMessage(error, 'Could not make slides.'), cause: error });
    }
  }

  useEffect(() => {
    let cancelled = false;
    const listed = (listQuery ? listDecks(apiBase, listQuery) : Promise.resolve<SavedDeck[]>([])).then((items) => {
      if (!cancelled) rememberDecks(items);
      return items;
    });
    if (mode === 'make') {
      // StrictMode (dev) runs this effect twice; a deck costs a unit, so it starts once.
      if (props.theme) { if (!autoStarted.current) { autoStarted.current = true; void make(props.theme, props.length); } }
      else setView({ kind: 'picker' });
    } else {
      listed.then((items) => {
        if (cancelled) return;
        // Never starts a deck by itself: with decks already made, they are listed first.
        if (items.length) setView({ kind: 'list' });
        else setView({ kind: 'picker' });
      }).catch((error: unknown) => {
        if (!cancelled) setView({ kind: 'error', message: errorMessage(error, 'Could not load your slides.'), cause: error });
      });
    }
    listed.catch(() => undefined);
    return () => { cancelled = true; };
    // Runs once per opening of the sheet.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { if (styleOpen) setStyleOpen(false); else onClose(); return; }
      if (view.kind !== 'deck' || (event.target as HTMLElement)?.closest('input, textarea')) return;
      const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
      if (step) setView({ ...view, index: Math.min(view.saved.deck.slides.length - 1, Math.max(0, view.index + step)) });
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [view, styleOpen, onClose]);

  async function switchTheme(saved: SavedDeck, next: ThemeId) {
    setStyleOpen(false);
    if (next === saved.deck.theme) return;
    setBusy('style');
    try {
      const updated = await setDeckTheme(apiBase, saved, next);
      setTheme(next);
      setView((current) => current.kind === 'deck' && current.saved.id === saved.id ? { ...current, saved: updated } : current);
      setDecks((current) => current?.map((item) => item.id === updated.id ? { ...item, deck: { ...item.deck, theme: next }, revision: updated.revision } : item) ?? current);
    } catch (error) {
      setNotice(errorMessage(error, 'Could not change the style.'));
    } finally {
      setBusy(null);
    }
  }

  async function downloadDeck(saved: SavedDeck, format: 'pdf' | 'pptx') {
    setBusy(format);
    setExportOpen(false);
    setNotice(null);
    const build = format === 'pptx' ? deckPptxBlob : deckPdfBlob;
    const name = deckFileName(saved.deck, format);
    try {
      const blob = await build(saved.deck, {
        linkFor: (src) => (source.kind === 'youtube' && source.videoId && 't' in src ? `https://www.youtube.com/watch?v=${encodeURIComponent(source.videoId)}&t=${src.t}s` : null),
        onProgress: (done, total) => { if (mounted.current) setBusy(`${format}:${done}/${total}`); },
      });
      downloadBlob(name, blob);
      setNotice(`Saved “${name}” to your Downloads folder.`);
    } catch (error) {
      setNotice(errorMessage(error, format === 'pptx' ? 'Could not make the PowerPoint.' : 'Could not make the PDF.'));
    } finally {
      if (mounted.current) setBusy(null);
    }
  }

  async function removeDeck(id: string) {
    setConfirmDelete(null);
    setBusy(`delete:${id}`);
    try {
      await deleteDeck(apiBase, id);
      const next = decksRef.current.filter((item) => item.id !== id);
      rememberDecks(next);
      if (view.kind === 'deck' && view.saved.id === id) setView(next.length ? { kind: 'list' } : { kind: 'picker' });
    } catch (error) {
      setNotice(errorMessage(error, 'Could not delete these slides.'));
    } finally {
      setBusy(null);
    }
  }

  const half = Math.floor((width - 10) / 2);
  const kicker = view.kind === 'making' ? 'MAKING SLIDES' : view.kind === 'picker' ? 'MAKE SLIDES' : 'SLIDES';
  const heading = view.kind === 'deck' ? view.saved.deck.title
    : view.kind === 'making' ? (view.deck?.title || videoTitle)
      : view.kind === 'picker' ? 'Pick a style'
        : view.kind === 'list' ? 'Your decks'
          : videoTitle;

  return (
    <div className="export-dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      {exportOpen && view.kind === 'deck' && <div className="slides-export-layer" onMouseDown={(event) => { event.stopPropagation(); if (event.target === event.currentTarget) setExportOpen(false); }}>
        <div className="slides-export-card" role="dialog" aria-modal="true" aria-labelledby="slides-export-title">
          <span className="export-dialog-kicker">EXPORT</span>
          <h3 id="slides-export-title">Take these slides with you</h3>
          <div className="slides-export-options">
            <button type="button" className="slides-export-option" onClick={() => void downloadDeck(view.saved, 'pdf')}>
              <span className="slides-export-badge is-pdf">PDF</span>
              <strong>PDF document</strong>
              <small>Easy to share and print. Timestamp links stay clickable.</small>
            </button>
            <button type="button" className="slides-export-option" onClick={() => void downloadDeck(view.saved, 'pptx')}>
              <span className="slides-export-badge is-pptx">PPTX</span>
              <strong>PowerPoint</strong>
              <small>Opens in PowerPoint, Keynote and Google Slides.</small>
            </button>
          </div>
          <button type="button" className="slides-export-cancel" onClick={() => setExportOpen(false)}>Not now</button>
        </div>
      </div>}
      <div className="export-dialog slides-sheet" role="dialog" aria-modal="true" aria-labelledby="slides-sheet-title">
        <div className="export-dialog-header">
          <div className="slides-sheet-heading">
            <span className="export-dialog-kicker">{kicker}</span>
            <h2 id="slides-sheet-title" dir="auto">{heading}</h2>
          </div>
          <button type="button" className="settings-close-button" onClick={onClose} aria-label="Close slides"><X size={16}/></button>
        </div>

        <div className="export-dialog-body slides-sheet-body">
          <div ref={bodyRef} className="slides-measure">
            {view.kind === 'loading' && <div className="slides-loading"><span className="button-spinner"/>Loading…</div>}

            {view.kind === 'picker' && <>
              <div className="slides-themes" role="radiogroup" aria-label="Slide style">
                {THEMES.map((id) => (
                  <button key={id} type="button" role="radio" aria-checked={theme === id} className={theme === id ? 'slides-theme is-selected' : 'slides-theme'} onClick={() => setTheme(id)}>
                    <SlideFrame deck={sample} index={0} width={half - 2} theme={id} className="slides-thumb"/>
                    <span className="slides-theme-name"><strong>{THEME_INFO[id].name}</strong><small>{THEME_INFO[id].hint}</small></span>
                  </button>
                ))}
              </div>
              <fieldset className="export-field">
                <legend>Length</legend>
                <div className="export-scopes slides-lengths">
                  {LENGTHS.map((id) => (
                    <button key={id} type="button" className={length === id ? 'export-scope is-selected' : 'export-scope'} onClick={() => setLength(id)}>
                      {LENGTH_LABEL[id]} · ~{LENGTH_SLIDES[id]}
                    </button>
                  ))}
                </div>
              </fieldset>
              <p className="slides-hint">Your style is remembered for the next deck. You can switch it any time, free.</p>
            </>}

            {view.kind === 'making' && <>
              <p className="slides-stage" role="status"><span className="button-spinner"/>{view.stage}{view.slides.length > 0 && ` ${view.slides.length} of ~${LENGTH_SLIDES[view.length]}`}</p>
              <div className="slides-grid">
                {view.slides.map((slide, index) => (
                  <SlideFrame key={slide.id} deck={{ ...(view.deck ?? { ...sample, theme }), slides: view.slides }} index={index} width={half} className="slides-thumb is-arriving"/>
                ))}
                {Array.from({ length: Math.max(0, LENGTH_SLIDES[view.length] - view.slides.length) }, (_, index) => (
                  <div key={`wait-${index}`} className="slides-thumb slides-skeleton" style={{ width: half, height: Math.round(half * 9 / 16) }}/>
                ))}
              </div>
              <p className="slides-hint">You can close this. The deck keeps building and shows up under the slides icon.</p>
            </>}

            {view.kind === 'deck' && (() => {
              const { saved, index } = view;
              const total = saved.deck.slides.length;
              const go = (next: number) => setView({ ...view, index: Math.min(total - 1, Math.max(0, next)) });
              return <>
                <div className="slides-stage-frame">
                  <SlideFrame deck={saved.deck} index={index} width={width} animate onSeek={onSeek} className="slides-main"/>
                </div>
                <div className="slides-nav">
                  <button type="button" className="tool-button" onClick={() => go(index - 1)} disabled={index === 0} aria-label="Previous slide"><ChevronLeft size={15}/></button>
                  <span>{index + 1} / {total}</span>
                  <button type="button" className="tool-button" onClick={() => go(index + 1)} disabled={index >= total - 1} aria-label="Next slide"><ChevronRight size={15}/></button>
                </div>
                <div className="slides-rail" aria-label="Slides">
                  {saved.deck.slides.map((slide, at) => (
                    <button key={slide.id} type="button" className={at === index ? 'slides-rail-item is-current' : 'slides-rail-item'} onClick={() => go(at)} aria-label={`Slide ${at + 1}`}>
                      <SlideFrame deck={saved.deck} index={at} width={96} className="slides-thumb"/>
                    </button>
                  ))}
                </div>
                <div className="slides-actions">
                  <a className="export-submit slides-action" href={deckUrl(saved, true)} target="_blank" rel="noreferrer"><Play size={13}/>Present</a>
                  <a className="export-cancel slides-action" href={deckUrl(saved)} target="_blank" rel="noreferrer"><PencilLine size={13}/>Edit in Library</a>
                  <button type="button" className="export-cancel slides-action" onClick={() => setExportOpen(true)} aria-haspopup="dialog" disabled={busy !== null}>
                    <FileDown size={13}/>{busy && busy !== 'style' ? `${busy.startsWith('pptx') ? 'PPTX' : 'PDF'} ${busy.includes(':') ? busy.split(':')[1] : '…'}` : 'Export'}
                  </button>
                </div>

                <div className="slides-tools">
                  <div className="slides-style">
                    <button type="button" className="export-open-button" onClick={() => setStyleOpen((open) => !open)} aria-expanded={styleOpen} disabled={busy === 'style'}>
                      Style: {THEME_INFO[saved.deck.theme].name}<ChevronDown size={12}/>
                    </button>
                    {styleOpen && <div className="slides-style-menu" role="menu">
                      {THEMES.map((id) => (
                        <button key={id} type="button" role="menuitemradio" aria-checked={saved.deck.theme === id} className={saved.deck.theme === id ? 'slides-theme is-selected' : 'slides-theme'} onClick={() => void switchTheme(saved, id)}>
                          <SlideFrame deck={saved.deck} index={0} width={half - 14} theme={id} className="slides-thumb"/>
                          <span className="slides-theme-name"><strong>{THEME_INFO[id].name}</strong></span>
                        </button>
                      ))}
                    </div>}
                  </div>
                  <button type="button" className="export-open-button" onClick={() => void make(saved.deck.theme, length)} title="Make new slides from this source"><Plus size={12}/>New slides</button>
                  {(decks?.length ?? 0) > 1 && <button type="button" className="export-open-button" onClick={() => setView({ kind: 'list' })}><Layers size={12}/>All decks ({decks!.length})</button>}
                </div>
              </>;
            })()}

            {view.kind === 'list' && <ul className="slides-list">
              {(decks ?? []).map((item) => (
                <li key={item.id} className="slides-list-item">
                  <button type="button" className="slides-list-open" onClick={() => void openDeck(item.id)}>
                    <SlideFrame deck={item.deck} index={0} width={112} className="slides-thumb"/>
                    <span><strong dir="auto">{item.deck.title}</strong><small>{item.slideCount} slides · {THEME_INFO[item.deck.theme].name} · {ago(item.updatedAt)}</small></span>
                  </button>
                  {confirmDelete === item.id
                    ? <button type="button" className="slides-delete is-confirm" onClick={() => void removeDeck(item.id)} disabled={busy !== null}>Delete?</button>
                    : <button type="button" className="slides-delete" onClick={() => setConfirmDelete(item.id)} aria-label="Delete deck" disabled={busy !== null}><Trash2 size={13}/></button>}
                </li>
              ))}
            </ul>}

            {view.kind === 'error' && <div className="summary-error slides-error" role="alert">
              <strong>Couldn’t make slides</strong>
              <span>{view.message}</span>
              <UpgradeNotice error={view.cause}/>
            </div>}

            {notice && <p className="slides-notice" role="status">{notice}</p>}
          </div>
        </div>

        {(view.kind === 'picker' || view.kind === 'error' || view.kind === 'list') && <div className="export-dialog-footer">
          <button type="button" className="export-cancel" onClick={onClose}>Close</button>
          {view.kind === 'picker' && <button type="button" className="export-submit" onClick={() => void make(theme, length)}><WandSparkles size={14}/>Make slides</button>}
          {view.kind === 'error' && (isDeckLimit(view.cause)
            ? <button type="button" className="export-submit" onClick={() => setView({ kind: 'list' })}><Presentation size={14}/>Your decks</button>
            : <button type="button" className="export-submit" onClick={() => setView({ kind: 'picker' })}><WandSparkles size={14}/>Try again</button>)}
          {view.kind === 'list' && <button type="button" className="export-submit" onClick={() => void make(theme, length)}><Plus size={14}/>New slides</button>}
        </div>}
      </div>
    </div>
  );
}
