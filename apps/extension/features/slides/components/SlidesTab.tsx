import {
  LENGTHS,
  LENGTH_SLIDES,
  THEMES,
  THEME_INFO,
  deckFileName,
  deckPdfBlob,
  deckPptxBlob,
  type DeckLength,
  type ThemeId,
} from '@noetix/slides';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ApiError,
  callApi,
  findRunningJob,
  getDeck,
  getPreferences,
  listDecks,
  saveDeck,
  stopJob,
  streamDeck,
  type ItemDetail,
  type SavedDeck,
} from '../../../shared/api/api';
import { GenProgress, serverStage } from '../../../shared/components/GenProgress';
import { t } from '../../../shared/i18n';
import {
  IconChevronLeft,
  IconChevronRight,
  IconDownload,
  IconExternal,
  IconSlides,
  IconTrash,
  IconX,
} from '../../../shared/ui/icons';
import { ErrorNote, Modal, Skeleton, toast } from '../../../shared/ui/ui';
import { applyBrandKit, loadBrandKit, saveBrandKit, type BrandKit } from '../../../shared/utils/brand-kit';
import { openWebPath } from '../../../shared/utils/web-links';
import { CostTag } from '../../credits/components/Credits';
import { itemChars } from '../../credits/services/credits.store';
import { BrandFields } from './BrandFields';
import { DeckList } from './DeckList';
import { SlideFrame, useWidth } from './SlideFrame';

type View =
  | { kind: 'list' }
  | { kind: 'making'; stage: string; made: number; total: number }
  | { kind: 'deck'; saved: SavedDeck; index: number };

const THEME_SWATCH: Record<ThemeId, string> = {
  aurora: '#38bdf8',
  editorial: '#1f5ff3',
  bold: '#1f5ff3',
  swiss: '#e11d48',
  sunset: '#f97316',
  notebook: '#eab308',
  forest: '#166534',
  ocean: '#0284c7',
  terminal: '#22c55e',
  royal: '#7c3aed',
};

function downloadBlob(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Slides tab inside StudyPanel: lists existing decks, creates a new deck with length,
 * BrandFields, and instructions, and lets the user preview slides, switch theme, export PDF/PPTX,
 * or open the full editor on noetixhub.com.
 */
export function SlidesTab({
  item,
  sourceWord,
  onSeek,
  makeTrigger,
}: {
  item: ItemDetail | null;
  sourceWord: string;
  onSeek?: (seconds: number) => void;
  makeTrigger?: number;
}) {
  const [decks, setDecks] = useState<SavedDeck[] | null>(null);
  const [view, setView] = useState<View>({ kind: 'list' });
  const [error, setError] = useState<unknown>(null);
  const [length, setLength] = useState<DeckLength>('standard');
  const [instructions, setInstructions] = useState('');
  const [kit, setKitState] = useState<BrandKit>(loadBrandKit);
  const [brandOpen, setBrandOpen] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [busyExport, setBusyExport] = useState<'pdf' | 'pptx' | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<SavedDeck | null>(null);
  const abort = useRef<AbortController | null>(null);
  const jobId = useRef<string | null>(null);
  const frameWrap = useRef<HTMLDivElement>(null);
  const frameWidth = useWidth(frameWrap, 340);

  const setKit = (next: BrandKit) => {
    setKitState(next);
    saveBrandKit(next);
  };

  const reload = useCallback(() => {
    if (!item) return;
    listDecks(item.id).then(setDecks).catch(setError);
  }, [item]);

  useEffect(() => {
    getPreferences()
      .then((p) => setLength(p.slide_length))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!item) return;
    setDecks(null);
    setView({ kind: 'list' });
    reload();
    // Slides still being made (the panel was closed or reloaded): show their progress again.
    let live = true;
    void findRunningJob(item.id, 'deck').then((id) => {
      if (id && live) void make(id);
    });
    // Leaving only stops watching: the slides keep being made and are saved.
    return () => {
      live = false;
      abort.current?.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item, reload]);

  useEffect(() => {
    if (makeTrigger) setFormOpen(true);
  }, [makeTrigger]);

  /** Makes a new deck, or with `resume` follows one already being made. */
  const make = async (resume?: string) => {
    if (!item) return;
    setError(null);
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    jobId.current = resume ?? null;
    const total = LENGTH_SLIDES[length];
    setView({ kind: 'making', stage: resume ? t('Still writing your slides…') : t('Planning your slides…'), made: 0, total });
    try {
      const prefs = resume ? null : await getPreferences().catch(() => null);
      let saved = await streamDeck(
        {
          contentId: item.id,
          length,
          language: prefs?.language ?? 'auto',
          theme: prefs?.slide_theme ?? null,
          instructions,
        },
        {
          onJob: (id, n) => {
            jobId.current = id;
            if (n) setView((v) => (v.kind === 'making' ? { ...v, total: n } : v));
          },
          onStage: (m) => setView((v) => (v.kind === 'making' ? { ...v, stage: serverStage(m) } : v)),
          onSlide: (i) =>
            setView((v) =>
              v.kind === 'making' ? { ...v, made: i + 1, stage: t('Writing slide {n}…', { n: i + 1 }) } : v,
            ),
        },
        controller.signal,
        resume,
      );
      jobId.current = null;
      if (!resume && (kit.name.trim() || kit.org.trim() || kit.logo || kit.accent)) {
        setView((v) => (v.kind === 'making' ? { ...v, stage: t('Adding your logo and details…') } : v));
        saved = await saveDeck(saved, applyBrandKit(saved.deck, kit));
      }
      setDecks((list) => [saved, ...(list ?? []).filter((d) => d.id !== saved.id)]);
      setInstructions('');
      setFormOpen(false);
      setView({ kind: 'deck', saved, index: 0 });
    } catch (e) {
      if (controller.signal.aborted) return;
      // Followed a job that ended while away: its deck, if any, is in the list.
      if (resume && e instanceof ApiError && e.status === 404) reload();
      else setError(e);
      setView({ kind: 'list' });
    }
  };

  const cancel = () => {
    abort.current?.abort();
    if (jobId.current) void stopJob(jobId.current);
    jobId.current = null;
    setView({ kind: 'list' });
  };

  const openDeck = async (summary: SavedDeck) => {
    setError(null);
    try {
      const full = summary.deck.slides.length > 1 ? summary : await getDeck(summary.id);
      setView({ kind: 'deck', saved: full, index: 0 });
    } catch (e) {
      setError(e);
    }
  };

  const switchTheme = async (saved: SavedDeck, theme: ThemeId) => {
    const optimistic = { ...saved, deck: { ...saved.deck, theme } };
    setView((v) => (v.kind === 'deck' ? { ...v, saved: optimistic } : v));
    try {
      const updated = await saveDeck(saved, optimistic.deck);
      setView((v) => (v.kind === 'deck' ? { ...v, saved: updated } : v));
      setDecks((list) => (list ?? []).map((d) => (d.id === updated.id ? updated : d)));
    } catch (e) {
      setError(e);
    }
  };

  const remove = async (saved: SavedDeck) => {
    setConfirmDelete(null);
    try {
      await callApi(`/decks/${encodeURIComponent(saved.id)}`, { method: 'DELETE' }, 'Could not delete these slides');
      setDecks((list) => (list ?? []).filter((d) => d.id !== saved.id));
      if (view.kind === 'deck' && view.saved.id === saved.id) setView({ kind: 'list' });
    } catch (e) {
      setError(e);
    }
  };

  const exportFile = async (saved: SavedDeck, kind: 'pdf' | 'pptx') => {
    setBusyExport(kind);
    setError(null);
    try {
      const blob = kind === 'pdf' ? await deckPdfBlob(saved.deck) : await deckPptxBlob(saved.deck);
      downloadBlob(deckFileName(saved.deck, kind), blob);
      toast(t('Downloaded'));
    } catch (e) {
      setError(e);
    } finally {
      setBusyExport(null);
    }
  };

  if (!item || (decks === null && !error)) {
    return (
      <div className="panel-body">
        <Skeleton shape="rows" count={3} />
      </div>
    );
  }

  if (view.kind === 'making') {
    return (
      <div className="panel-body">
        <GenProgress
          stage={view.stage}
          made={view.made}
          total={view.total}
          label={(d, total) => t('{done} of about {total} slides', { done: d, total })}
        />
        <button type="button" className="btn sm" style={{ alignSelf: 'center' }} onClick={cancel}>
          {t('Cancel')}
        </button>
      </div>
    );
  }

  if (view.kind === 'deck') {
    const { saved, index } = view;
    const total = saved.deck.slides.length;
    return (
      <div className="panel-body ext-deck-viewer">
        <ErrorNote error={error} />
        <div className="quiz-top">
          <button
            type="button"
            className="icon-btn"
            onClick={() => setView({ kind: 'list' })}
            aria-label={t('Back')}
            title={t('Back')}
          >
            <IconX size={16} />
          </button>
          <b className="fc-title" dir="auto">
            {saved.deck.title || t('Your slides')}
          </b>
          <button
            type="button"
            className="icon-btn"
            aria-label={t('Delete')}
            title={t('Delete')}
            onClick={() => setConfirmDelete(saved)}
          >
            <IconTrash size={15} />
          </button>
        </div>

        <div ref={frameWrap} style={{ width: '100%', borderRadius: 14, overflow: 'hidden', border: '1px solid var(--line)' }}>
          <SlideFrame deck={saved.deck} index={index} width={frameWidth} onSeek={onSeek} />
        </div>

        <div className="ext-deck-controls">
          <button
            type="button"
            className="icon-btn sm"
            disabled={index <= 0}
            onClick={() => setView({ ...view, index: Math.max(0, index - 1) })}
            aria-label={t('Previous slide')}
          >
            <IconChevronLeft size={16} className="flip-rtl" />
          </button>
          <span className="muted" style={{ fontSize: 12.5, fontVariantNumeric: 'tabular-nums' }}>
            {t('{done} of {total}', { done: index + 1, total })}
          </span>
          <button
            type="button"
            className="icon-btn sm"
            disabled={index + 1 >= total}
            onClick={() => setView({ ...view, index: Math.min(total - 1, index + 1) })}
            aria-label={t('Next slide')}
          >
            <IconChevronRight size={16} className="flip-rtl" />
          </button>
        </div>

        <div className="ext-deck-themes" role="group" aria-label={t('Theme')}>
          {THEMES.map((id) => {
            const info = THEME_INFO[id];
            return (
              <button
                key={id}
                type="button"
                className={`ext-deck-theme-btn${saved.deck.theme === id ? ' on' : ''}`}
                onClick={() => void switchTheme(saved, id)}
              >
                <span className="ext-deck-theme-dot" style={{ background: THEME_SWATCH[id] }} />
                {info.name}
              </button>
            );
          })}
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <button
            type="button"
            className="btn sm"
            disabled={busyExport !== null}
            onClick={() => void exportFile(saved, 'pdf')}
          >
            <IconDownload size={14} />
            {busyExport === 'pdf' ? t('Preparing…') : 'PDF'}
          </button>
          <button
            type="button"
            className="btn sm"
            disabled={busyExport !== null}
            onClick={() => void exportFile(saved, 'pptx')}
          >
            <IconDownload size={14} />
            {busyExport === 'pptx' ? t('Preparing…') : 'PowerPoint'}
          </button>
          <button
            type="button"
            className="btn primary sm"
            style={{ marginInlineStart: 'auto' }}
            onClick={() => openWebPath(`/slides/${encodeURIComponent(saved.id)}`)}
          >
            <IconExternal size={14} />
            {t('Open in Noetix')}
          </button>
        </div>
        {confirmDelete && (
          <Modal title={t('Delete slides')} onClose={() => setConfirmDelete(null)}>
            <p style={{ margin: 0, color: 'var(--muted)' }}>
              {t('Delete “{title}”? This can’t be undone.', { title: confirmDelete.deck.title || t('Your slides') })}
            </p>
            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
              <button type="button" className="btn" onClick={() => setConfirmDelete(null)}>
                {t('Cancel')}
              </button>
              <button type="button" className="btn danger" onClick={() => void remove(confirmDelete)}>
                {t('Delete')}
              </button>
            </div>
          </Modal>
        )}
      </div>
    );
  }

  const form = (
    <div className="study-form">
      <div className="study-form-row">
        <span>{t('Length')}</span>
        <div className="seg" role="group" aria-label={t('Length')}>
          {LENGTHS.map((l) => (
            <button key={l} type="button" aria-pressed={length === l} onClick={() => setLength(l)}>
              {l === 'short' ? t('Short') : l === 'standard' ? t('Standard') : t('Detailed')} · {LENGTH_SLIDES[l]}
            </button>
          ))}
        </div>
      </div>
      <input
        className="input"
        value={instructions}
        maxLength={600}
        onChange={(e) => setInstructions(e.target.value)}
        placeholder={t('Who it’s for, what to focus on, the tone.')}
        aria-label={t('Instructions for the AI')}
      />
      <button
        type="button"
        className="btn sm"
        style={{ alignSelf: 'flex-start' }}
        onClick={() => setBrandOpen((v) => !v)}
        aria-expanded={brandOpen}
      >
        {t('Make it yours')}
      </button>
      {brandOpen && <BrandFields kit={kit} onChange={setKit} />}
      <button type="button" className="btn primary" onClick={() => void make()}>
        <IconSlides size={16} />
        {t('Create slides')}
        <CostTag action="slides" chars={itemChars(item)} />
      </button>
    </div>
  );

  const emptyDesc =
    sourceWord === 'video'
      ? t('Turn this video into slides')
      : sourceWord === 'webpage'
        ? t('Turn this page into slides')
        : t('Turn this PDF into slides');

  return (
    <div className="panel-body slides-tab">
      <ErrorNote error={error} />
      {decks && decks.length === 0 ? (
        <div className="empty study-empty">
          <span className="study-icon">
            <IconSlides size={26} />
          </span>
          <h3>{t('No slides yet')}</h3>
          <p>{emptyDesc}</p>
          {form}
        </div>
      ) : (
        <>
          <div className="slides-tab-head">
            <b>{decks?.length === 1 ? t('1 slide deck') : t('{n} slide decks', { n: decks?.length ?? 0 })}</b>
            <button type="button" className="btn primary sm" onClick={() => setFormOpen((v) => !v)} aria-expanded={formOpen}>
              <IconSlides size={15} />
              {t('Make slides')}
            </button>
          </div>
          {formOpen && form}
          {decks && <DeckList decks={decks} min={200} onSelect={(d) => void openDeck(d)} />}
        </>
      )}
      {confirmDelete && (
        <Modal title={t('Delete slides')} onClose={() => setConfirmDelete(null)}>
          <p style={{ margin: 0, color: 'var(--muted)' }}>
            {t('Delete “{title}”? This can’t be undone.', { title: confirmDelete.deck.title || t('Your slides') })}
          </p>
          <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
            <button type="button" className="btn" onClick={() => setConfirmDelete(null)}>
              {t('Cancel')}
            </button>
            <button type="button" className="btn danger" onClick={() => void remove(confirmDelete)}>
              {t('Delete')}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
