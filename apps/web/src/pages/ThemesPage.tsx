import { t } from '../i18n';
import {
  deckFileName, deckPdfBlob, deckPptxBlob, getField, setField, textFields, THEME_INFO, THEMES,
  type Deck, type Slide, type SlideSource, type ThemeId,
} from '@noetix/slides';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BrandFields } from '../components/BrandFields';
import {
  IconArrowUp, IconCheck, IconChevronDown, IconChevronLeft, IconChevronRight, IconCopy, IconDownload,
  IconPen, IconPlay, IconRedo, IconStar, IconTrash, IconUndo, IconX,
} from '../components/icons';
import { ErrorNote, Stage, toast } from '../components/ui';
import { getDeck, rewriteSlide, saveDeck, type SavedDeck } from '../lib/api';
import { applyBrandKit, loadBrandKit, saveBrandKit, type BrandKit } from '../lib/brand-kit';
import { Link, useRouter } from '../lib/router';
import { SlideFrame, useWidth } from '../slides/SlideFrame';

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

type View = 'edit' | 'theme' | 'brand';
type SaveState = 'saved' | 'saving' | 'waiting' | 'error';

const MAX_REWRITES = 20;
const AI_IDEAS = [t('Make it shorter'), t('Simpler words'), t('More detail'), t('More engaging title'), t('Turn it into a comparison'), t('Fix the language')];

/** The slide fields as the editor shows them: a code block is one box, not a box per line. */
function fieldsOf(slide: Slide): { path: string; value: string; multiline: boolean }[] {
  const out: { path: string; value: string; multiline: boolean }[] = [];
  const seen = new Set<string>();
  for (const f of textFields(slide)) {
    if (f.path === 'notes') continue;
    const whole = /^(code|terminal)\.\d+$/.test(f.path) ? f.path.split('.')[0]! : null;
    if (whole) {
      if (seen.has(whole)) continue;
      seen.add(whole);
      out.push({ path: whole, value: getField(slide, whole) ?? '', multiline: true });
    } else {
      out.push({ path: f.path, value: f.value, multiline: /quote|context|text|subtitle|takeaways|points/.test(f.path) });
    }
  }
  return out;
}

function labelFor(path: string, layout: Slide['layout']): string {
  const n = (s: string) => Number(s) + 1;
  const parts = path.split('.');
  const fixed: Record<string, string> = {
    kicker: t('Small heading'), title: t('Title'), subtitle: layout === 'cover' ? t('Presenter / subtitle') : t('Subtitle'), number: t('Number'),
    value: t('Big number'), label: t('What the number means'), context: t('Context'), quote: t('Quote'), speaker: t('Who said it'),
    file: t('File name'), code: t('Code'), terminal: t('Terminal output'),
  };
  if (fixed[path]) return fixed[path]!;
  if (parts[0] === 'bullets') return t('Point {n}', { n: n(parts[1]!) });
  if (parts[0] === 'cards') return parts[2] === 'heading' ? t('Card {n} · heading', { n: n(parts[1]!) }) : t('Card {n} · text', { n: n(parts[1]!) });
  if (parts[0] === 'takeaways') return t('Takeaway {n}', { n: n(parts[1]!) });
  if (parts[0] === 'steps') return parts[2] ? (parts[2] === 'label' ? t('Step {n} · label', { n: n(parts[1]!) }) : t('Step {n} · text', { n: n(parts[1]!) })) : t('Step {n}', { n: n(parts[1]!) });
  if (parts[0] === 'left' || parts[0] === 'right') {
    const side = parts[0] === 'left' ? t('First side') : t('Second side');
    return parts[1] === 'heading' ? t('{side} · heading', { side }) : t('{side} · point {n}', { side, n: n(parts[2]!) });
  }
  return path;
}

const LAYOUT_NAMES: Record<Slide['layout'], string> = {
  cover: t('Cover'), section: t('Section'), bullets: t('Points'), stat: t('Big number'), quote: t('Quote'), cards: t('Cards'),
  code: t('Code'), compare: t('Comparison'), timeline: t('Timeline'), closing: t('Closing'),
};

const newId = () => `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export function ThemesPage({ deckId }: { deckId: string }) {
  const { search } = useRouter();
  const [view, setView] = useState<View>(search.get('step') === 'theme' ? 'theme' : 'edit');
  const [deck, setDeck] = useState<Deck | null>(null);
  const [meta, setMeta] = useState<SavedDeck | null>(null);
  const [past, setPast] = useState<Deck[]>([]);
  const [future, setFuture] = useState<Deck[]>([]);
  const [sel, setSel] = useState(0);
  const [saveState, setSaveState] = useState<SaveState>('saved');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState('');
  const [present, setPresent] = useState<number | null>(null);

  // Saving: edits are sent a moment after the last change, one save at a time.
  const savedRef = useRef<SavedDeck | null>(null);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const timer = useRef(0);
  const deckRef = useRef<Deck | null>(null);
  deckRef.current = deck;

  useEffect(() => {
    getDeck(deckId).then((d) => { savedRef.current = d; setMeta(d); setDeck(d.deck); }).catch(setError);
  }, [deckId]);

  const flush = useCallback(() => {
    window.clearTimeout(timer.current);
    const snapshot = deckRef.current;
    if (!snapshot || !savedRef.current) return queue.current;
    setSaveState('saving');
    queue.current = queue.current.then(async () => {
      try {
        savedRef.current = await saveDeck(savedRef.current!, snapshot);
        if (deckRef.current === snapshot) setSaveState('saved');
      } catch (cause) {
        setSaveState('error');
        setError(cause);
      }
    });
    return queue.current;
  }, []);

  const schedule = useCallback(() => {
    setSaveState('waiting');
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flush(), 700);
  }, [flush]);

  // Save what is pending before the page goes away.
  const pending = useRef(false);
  pending.current = saveState === 'waiting';
  useEffect(() => () => { if (pending.current) void flush(); }, [flush]);

  // Typing in one box is one undo step, not one per letter.
  const lastKey = useRef<{ key: string; at: number }>({ key: '', at: 0 });
  const change = useCallback((next: Deck, key = '') => {
    const prev = deckRef.current;
    if (!prev) return;
    const now = Date.now();
    const coalesce = key && lastKey.current.key === key && now - lastKey.current.at < 1500;
    lastKey.current = { key, at: now };
    if (!coalesce) { setPast((p) => [...p.slice(-49), prev]); setFuture([]); }
    setDeck(next);
    schedule();
  }, [schedule]);

  const undo = useCallback(() => {
    setPast((p) => {
      if (!p.length || !deckRef.current) return p;
      const prev = p[p.length - 1]!;
      setFuture((f) => [deckRef.current!, ...f]);
      setDeck(prev);
      lastKey.current = { key: '', at: 0 };
      schedule();
      return p.slice(0, -1);
    });
  }, [schedule]);
  const redo = useCallback(() => {
    setFuture((f) => {
      if (!f.length || !deckRef.current) return f;
      const next = f[0]!;
      setPast((p) => [...p, deckRef.current!]);
      setDeck(next);
      lastKey.current = { key: '', at: 0 };
      schedule();
      return f.slice(1);
    });
  }, [schedule]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement | null)?.closest('input, textarea, [contenteditable="true"]');
      if (typing || present !== null || !(e.ctrlKey || e.metaKey)) return;
      if (e.key.toLowerCase() === 'z' && !e.shiftKey) { e.preventDefault(); undo(); }
      else if (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey)) { e.preventDefault(); redo(); }
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [undo, redo, present]);

  useEffect(() => { if (deck && sel > deck.slides.length - 1) setSel(deck.slides.length - 1); }, [deck, sel]);

  const linkFor = meta?.sourceType === 'youtube'
    ? (src: SlideSource) => ('t' in src ? `https://www.youtube.com/watch?v=${encodeURIComponent(meta.sourceId)}&t=${src.t}s` : null)
    : undefined;

  const exportAs = async (kind: 'pptx' | 'pdf') => {
    if (!deck) return;
    setBusy(kind === 'pptx' ? t('Building the PowerPoint…') : t('Building the PDF…'));
    setError(null);
    try {
      const blob = kind === 'pptx' ? await deckPptxBlob(deck, { linkFor }) : await deckPdfBlob(deck, { linkFor });
      download(blob, deckFileName(deck, kind));
      toast(kind === 'pptx' ? t('PowerPoint downloaded.') : t('PDF downloaded.'));
    } catch (cause) {
      setError(cause);
    } finally {
      setBusy('');
    }
  };

  return (
    <main className="main glow-tr">
      <div className="page studio-page" style={{ paddingBottom: 24 }}>
        <div className="studio-head">
          <Link to="/slides" className="back-link"><IconChevronLeft size={15} />{t("Make other slides")}</Link>
          <div className="studio-title">
            <h1 className="page-title" title={deck?.title}>{deck?.title || t('Your slides')}</h1>
            {deck && <SaveBadge state={saveState} onRetry={() => void flush()} />}
          </div>
          <div className="studio-tabs" role="tablist" aria-label={t("Slides")}>
            {([['edit', t('Edit slides')], ['theme', t('Theme')], ['brand', t('Logo & brand')]] as const).map(([v, label]) => (
              <button key={v} role="tab" aria-selected={view === v} className={view === v ? 'on' : ''} onClick={() => setView(v)}>{label}</button>
            ))}
            <span className="grow" />
            <button className="icon-btn sm" onClick={undo} disabled={!past.length} aria-label={t("Undo")} title={t("Undo (Ctrl+Z)")}><IconUndo size={15} /></button>
            <button className="icon-btn sm" onClick={redo} disabled={!future.length} aria-label={t("Redo")} title={t("Redo (Ctrl+Y)")}><IconRedo size={15} /></button>
          </div>
        </div>
        <ErrorNote error={error} />
        {!deck && !error && <Stage text="Opening your slides…" />}
        {deck && view === 'edit' && <Editor deck={deck} deckId={deckId} sel={sel} onSel={setSel} change={change} />}
        {deck && view === 'theme' && <ThemePicker deck={deck} onPick={(t) => { change({ ...deck, theme: t }); }} onDone={() => setView('edit')} />}
        {deck && view === 'brand' && <BrandView deck={deck} change={change} />}
      </div>
      {deck && (
        <div className="action-bar">
          <div>
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              <b>{t('{name} theme', { name: THEME_INFO[deck.theme].name })}</b>
              <small>{t('{n} slides · 16:9', { n: deck.slides.length })}</small>
            </div>
            <div className="end">
              {busy && <span className="stage" style={{ color: 'var(--inverse-muted)' }}><span className="spinner" />{busy}</span>}
              <button className="btn primary" onClick={() => void exportAs('pptx')} disabled={Boolean(busy)}><IconDownload size={16} />{t("Download PPTX")}</button>
              <button className="btn ghost" onClick={() => void exportAs('pdf')} disabled={Boolean(busy)}>{t("PDF")}</button>
              <button className="btn ghost" onClick={() => setPresent(view === 'edit' ? sel : 0)}><IconPlay size={14} />{t("Present")}</button>
            </div>
          </div>
        </div>
      )}
      {present !== null && deck && <Present deck={deck} start={present} onClose={() => setPresent(null)} />}
    </main>
  );
}

function SaveBadge({ state, onRetry }: { state: SaveState; onRetry: () => void }) {
  if (state === 'error') return <button className="save-badge err" onClick={onRetry}>{t("Not saved · Try again")}</button>;
  if (state === 'saved') return <span className="save-badge ok"><IconCheck size={13} />{t("Saved")}</span>;
  return <span className="save-badge"><span className="spinner" style={{ width: 11, height: 11 }} />{t("Saving…")}</span>;
}

/* ------------------------------------------------------------------ edit */

function Editor({ deck, deckId, sel, onSel, change }: {
  deck: Deck; deckId: string; sel: number; onSel: (i: number) => void; change: (d: Deck, key?: string) => void;
}) {
  const slide = deck.slides[sel] ?? deck.slides[0]!;
  const [stageRef, stageW] = useWidth();
  const [ask, setAsk] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState<unknown>(null);
  const [left, setLeft] = useState<number | null>(null);
  const [flash, setFlash] = useState('');
  const fields = useMemo(() => fieldsOf(slide), [slide]);

  const setSlide = (next: Slide, key?: string) => change({ ...deck, slides: deck.slides.map((s, i) => (i === sel ? next : s)) }, key);
  const move = (d: -1 | 1) => {
    const to = sel + d;
    if (to < 0 || to >= deck.slides.length) return;
    const slides = [...deck.slides];
    [slides[sel], slides[to]] = [slides[to]!, slides[sel]!];
    change({ ...deck, slides });
    onSel(to);
  };
  const duplicate = () => {
    if (deck.slides.length >= 30) { toast('A deck can have up to 30 slides.'); return; }
    const copy = { ...JSON.parse(JSON.stringify(slide)), id: newId() } as Slide;
    const slides = [...deck.slides];
    slides.splice(sel + 1, 0, copy);
    change({ ...deck, slides });
    onSel(sel + 1);
  };
  const remove = () => {
    if (deck.slides.length <= 1) return;
    change({ ...deck, slides: deck.slides.filter((_, i) => i !== sel) });
    onSel(Math.max(0, sel - 1));
    toast('Slide deleted. Press Undo to bring it back.');
  };

  const rewrite = async (instruction: string) => {
    setAiBusy(true);
    setAiError(null);
    try {
      const r = await rewriteSlide(deckId, slide, instruction);
      setLeft(r.left);
      setSlide(r.slide);
      setAsk('');
      setFlash(slide.id);
      window.setTimeout(() => setFlash(''), 1400);
      toast('Slide rewritten. Press Undo to go back.');
    } catch (cause) {
      setAiError(cause);
    } finally {
      setAiBusy(false);
    }
  };

  // Clicking a piece of text on the slide jumps to its box.
  const focusFrom = (e: React.MouseEvent) => {
    const path = (e.target as HTMLElement).closest('[data-field]')?.getAttribute('data-field');
    if (!path) return;
    const id = `fld-${/^(code|terminal)\.\d+$/.test(path) ? path.split('.')[0] : path}`;
    const el = document.getElementById(id) as HTMLInputElement | HTMLTextAreaElement | null;
    if (el) { el.focus(); el.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
  };

  const bigW = stageW > 0 ? Math.min(stageW, 1100) : 0;
  return (
    <div className="studio">
      <nav className="studio-rail" aria-label={t("Slides")}>
        {deck.slides.map((s, i) => (
          <button key={s.id} className={`rail-item${i === sel ? ' on' : ''}`} onClick={() => onSel(i)} aria-label={`Slide ${i + 1}`} aria-current={i === sel}>
            <span className="rail-num">{i + 1}</span>
            <SlideFrame deck={deck} index={i} width={150} />
          </button>
        ))}
      </nav>

      <section className="studio-stage">
        <div className="stage-bar">
          <b>{t('Slide {n}', { n: sel + 1 })}</b><span className="layout-tag">{LAYOUT_NAMES[slide.layout]}</span>
          <span className="grow" />
          <button className="icon-btn sm" onClick={() => move(-1)} disabled={sel === 0} aria-label={t("Move up")} title={t("Move earlier")}><IconArrowUp size={15} /></button>
          <button className="icon-btn sm" onClick={() => move(1)} disabled={sel === deck.slides.length - 1} aria-label={t("Move down")} title={t("Move later")}><IconChevronDown size={15} /></button>
          <button className="icon-btn sm" onClick={duplicate} aria-label={t("Duplicate")} title={t("Duplicate")}><IconCopy size={15} /></button>
          <button className="icon-btn sm danger" onClick={remove} disabled={deck.slides.length <= 1} aria-label={t("Delete slide")} title={t("Delete slide")}><IconTrash size={15} /></button>
        </div>
        <div ref={stageRef} className={`stage-frame${flash === slide.id ? ' flash' : ''}${aiBusy ? ' working' : ''}`} onClick={focusFrom}>
          {bigW > 0 && <SlideFrame deck={deck} index={sel} width={bigW} />}
          {aiBusy && <div className="stage-working"><span className="spinner" />{t("Rewriting this slide…")}</div>}
        </div>
        <p className="stage-hint"><IconPen size={13} />{t("Click any text on the slide to edit it.")}</p>
      </section>

      <aside className="studio-panel">
        <div className="ai-box">
          <div className="ai-head"><IconStar size={16} /><b>{t("Edit with AI")}</b><span className="grow" /><small>{left === null ? t('{n} per deck', { n: MAX_REWRITES }) : t('{n} left', { n: left })}</small></div>
          <textarea
            className="textarea" rows={3} maxLength={300} value={ask} disabled={aiBusy}
            placeholder={t('What should change on slide {n}? e.g. “Explain it for beginners” or “Make the title punchier”', { n: sel + 1 })}
            onChange={(e) => setAsk(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && ask.trim()) { e.preventDefault(); void rewrite(ask); } }}
          />
          <div className="chips tight">
            {AI_IDEAS.map((idea) => <button key={idea} className="chip sm" disabled={aiBusy || left === 0} onClick={() => void rewrite(idea)}>{idea}</button>)}
          </div>
          <button className="btn primary" disabled={aiBusy || left === 0} onClick={() => void rewrite(ask)}>
            {aiBusy ? <span className="spinner" /> : <IconStar size={15} />}{ask.trim() ? t('Rewrite slide {n}', { n: sel + 1 }) : t('Improve slide {n}', { n: sel + 1 })}
          </button>
          <ErrorNote error={aiError} />
        </div>

        <div className="fields">
          <b className="fields-title">{t("Text on this slide")}</b>
          {fields.map((f) => (
            <label key={f.path} className="field" htmlFor={`fld-${f.path}`}>
              <span>{labelFor(f.path, slide.layout)}</span>
              {f.multiline ? (
                <textarea id={`fld-${f.path}`} className={`textarea${f.path === 'code' || f.path === 'terminal' ? ' mono' : ''}`} rows={f.path === 'code' ? 6 : 2} value={f.value} onChange={(e) => setSlide(setField(slide, f.path, e.target.value), `${slide.id}:${f.path}`)} />
              ) : (
                <input id={`fld-${f.path}`} className="input" value={f.value} onChange={(e) => setSlide(setField(slide, f.path, e.target.value), `${slide.id}:${f.path}`)} />
              )}
            </label>
          ))}
          <label className="field" htmlFor="fld-notes">
            <span>{t("Speaker notes")} <small style={{ color: 'var(--muted-2)' }}>{t("only you see these")}</small></span>
            <textarea id="fld-notes" className="textarea" rows={3} maxLength={1000} value={slide.notes ?? ''} placeholder={t("What to say on this slide…")}
              onChange={(e) => { const { notes: _old, ...rest } = slide; setSlide((e.target.value ? { ...rest, notes: e.target.value } : rest) as Slide, `${slide.id}:notes`); }} />
          </label>
        </div>
      </aside>
    </div>
  );
}

/* ------------------------------------------------------------------ theme */

function ThemePicker({ deck, onPick, onDone }: { deck: Deck; onPick: (t: ThemeId) => void; onDone: () => void }) {
  const [gridRef, gridWidth] = useWidth();
  const cols = gridWidth > 0 ? Math.max(1, Math.floor((gridWidth + 18) / (190 + 18))) : 1;
  const thumbW = gridWidth > 0 ? Math.floor((gridWidth - (cols - 1) * 18) / cols) - 16 : 0;
  return (
    <>
      <div className="row" style={{ alignItems: 'center' }}>
        <p className="page-lede grow" style={{ margin: 0 }}>{t('Pick a look for your {n} slides. You can switch it any time.', { n: deck.slides.length })}</p>
        <button className="btn" onClick={onDone}><IconPen size={15} />{t("Edit the slides")}</button>
      </div>
      <div className="theme-grid" ref={gridRef}>
        {thumbW > 0 && THEMES.map((t) => (
          <button key={t} className={`theme-card${t === deck.theme ? ' on' : ''}`} onClick={() => onPick(t)} aria-pressed={t === deck.theme}>
            <div className="thumb"><SlideFrame deck={deck} index={0} width={thumbW} theme={t} /></div>
            <span className="name">{THEME_INFO[t].name}{t === deck.theme && <IconCheck size={16} style={{ color: 'var(--blue)' }} />}</span>
            <span className="hint">{THEME_INFO[t].hint}</span>
          </button>
        ))}
      </div>
      <section style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <b>{t("All slides")}</b>
        <div className="deck-strip">{deck.slides.map((s, i) => <SlideFrame key={s.id} deck={deck} index={i} width={220} />)}</div>
      </section>
    </>
  );
}

/* ------------------------------------------------------------------ brand */

function kitOf(deck: Deck): BrandKit {
  const saved = loadBrandKit();
  const cover = deck.slides[0]?.layout === 'cover' ? deck.slides[0] : null;
  return {
    name: cover && saved.name && cover.subtitle === saved.name ? saved.name : '',
    org: deck.labels.brand ?? '',
    logo: deck.labels.logo ?? '',
    accent: deck.labels.accent ?? '',
  };
}

function BrandView({ deck, change }: { deck: Deck; change: (d: Deck, key?: string) => void }) {
  const [kit, setKit] = useState<BrandKit>(() => kitOf(deck));
  const [previewRef, previewW] = useWidth();
  const update = (next: BrandKit, key: string) => {
    setKit(next);
    saveBrandKit(next);
    change(applyBrandKit(deck, next), `brand:${key}`);
  };
  const removeNoetix = deck.labels.brand === undefined && !deck.labels.logo;
  const second = deck.slides.findIndex((s, i) => i > 0 && s.layout !== 'closing');
  const w = previewW > 0 ? Math.floor((previewW - 14) / 2) : 0;
  return (
    <div className="brand-view">
      <section className="card brand-card">
        <div>
          <b>{t("Your logo and identity")}</b>
          <p className="form-hint">{t("The cover introduces you and your organization. Your logo sits on the cover and the closing slide and in the corner of every slide, and your color replaces the theme’s.")}</p>
        </div>
        <BrandFields
          kit={kit}
          onChange={(next) => update(next, next.logo !== kit.logo ? 'logo' : next.accent !== kit.accent ? 'accent' : next.name !== kit.name ? 'name' : 'org')}
        />
        {removeNoetix && <p className="form-hint" style={{ margin: 0 }}>{t("Slides show “Noetix” in the corner until you add your organization or logo.")}</p>}
        <p className="form-hint" style={{ margin: 0 }}>{t("Saved on this device for your next decks too.")}</p>
      </section>
      <section className="brand-preview" ref={previewRef}>
        {w > 0 && (
          <>
            <SlideFrame deck={deck} index={0} width={w} />
            {second > 0 && <SlideFrame deck={deck} index={second} width={w} />}
          </>
        )}
      </section>
    </div>
  );
}

/* ------------------------------------------------------------------ present */

function Present({ deck, start, onClose }: { deck: Deck; start: number; onClose: () => void }) {
  const [i, setI] = useState(start);
  const [size, setSize] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }));
  const go = useCallback((d: number) => setI((n) => Math.min(deck.slides.length - 1, Math.max(0, n + d))), [deck.slides.length]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (['ArrowRight', 'PageDown', ' '].includes(e.key)) go(deck.dir === 'rtl' ? -1 : 1);
      else if (['ArrowLeft', 'PageUp'].includes(e.key)) go(deck.dir === 'rtl' ? 1 : -1);
    };
    const resize = () => setSize({ w: window.innerWidth, h: window.innerHeight });
    document.addEventListener('keydown', key);
    window.addEventListener('resize', resize);
    document.documentElement.requestFullscreen?.().catch(() => undefined);
    return () => {
      document.removeEventListener('keydown', key);
      window.removeEventListener('resize', resize);
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    };
  }, [go, onClose, deck.dir]);
  const width = Math.floor(Math.min(size.w, (size.h * 1280) / 720));
  return (
    <div className="present" role="dialog" aria-label={t("Presenting")}>
      <SlideFrame deck={deck} index={i} width={width} animate />
      <div className="ctrl">
        <button onClick={() => go(-1)} aria-label={t("Previous slide")}><IconChevronLeft size={18} /></button>
        <span>{i + 1} / {deck.slides.length}</span>
        <button onClick={() => go(1)} aria-label={t("Next slide")}><IconChevronRight size={18} /></button>
        <button onClick={onClose} aria-label={t("Stop presenting")}><IconX size={16} /></button>
      </div>
    </div>
  );
}
