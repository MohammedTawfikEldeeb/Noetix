import { CostTag } from '../components/Credits';
import { formatNumber, t } from '../i18n';
import { LENGTH_SLIDES, LENGTHS, normalizeDeck, type Deck, type DeckLength } from '@noetix/slides';
import { useEffect, useMemo, useRef, useState } from 'react';
import { IconArrowRight, IconCheck, IconUpload, PdfMark } from '../components/icons';
import { BrandFields } from '../components/BrandFields';
import { applyBrandKit, loadBrandKit, saveBrandKit, type BrandKit } from '../lib/brand-kit';
import { ErrorNote, SourcePicker, type SourceKind } from '../components/ui';
import { DeckList } from '../components/DeckList';
import { serverStage } from '../components/GenProgress';
import {
  findRunningJob, getPreferences, listLibrary, saveDeck, savePdf, saveText, streamDeck, youtubeId,
  type LibraryItem, type OutputLanguage, type SavedDeck, listAllDecks } from '../lib/api';
import { LANGUAGES } from '../lib/languages';
import { extractWebPdf } from '../lib/pdf-extract';
import { saveWebPdf } from '../lib/pdf-store';
import { useRouter } from '../lib/router';
import { SlideFrame } from '../slides/SlideFrame';
import { SourceBadge } from './HomePage';

const SAMPLE: Deck = normalizeDeck({
  v: 1, title: t('Your slides'), language: 'en', dir: 'ltr', theme: 'editorial', source: 'Noetix', labels: { part: 'Part', vs: 'vs' },
  slides: [{ id: 's1', layout: 'cover', kicker: 'Noetix', title: t('Make slides from anything'), subtitle: t('10 themes') }],
});


export function SlidesPage() {
  const { navigate, search } = useRouter();
  const presetContent = search.get('content');
  const [text, setText] = useState('');
  const [kind, setKind] = useState<SourceKind>('youtube');
  const [link, setLink] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [library, setLibrary] = useState<LibraryItem[]>([]);
  const [picked, setPicked] = useState<string | null>(presetContent);
  const [kit, setKitState] = useState<BrandKit>(loadBrandKit);
  const setKit = (k: BrandKit) => { setKitState(k); saveBrandKit(k); };
  const [instructions, setInstructions] = useState('');
  const [length, setLength] = useState<DeckLength>('standard');
  const [language, setLanguage] = useState<OutputLanguage>('auto');
  const [stage, setStage] = useState('');
  const [made, setMade] = useState(0);
  const [total, setTotal] = useState<number | null>(null);
  const [error, setError] = useState<unknown>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const fanRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    getPreferences().then((p) => { setLength(p.slide_length); setLanguage(p.language); }).catch(() => undefined);
    listLibrary({ limit: 8 }).then((r) => setLibrary(r.items)).catch(() => undefined);
    // Slides still being made (the page was reloaded or left): follow them again and open them when ready.
    let live = true;
    void findRunningJob(null, 'deck').then(async (id) => {
      if (!id || !live) return;
      setStage(t('Still writing your slides…'));
      try {
        const saved = await streamDeck({}, {
          onJob: (_id, n) => { if (n) setTotal(n); },
          onStage: (m) => setStage(serverStage(m)),
          onSlide: (i) => { setMade(i + 1); setStage(t('Writing slide {n}…', { n: i + 1 })); },
        }, undefined, id);
        if (live) navigate(`/slides/${saved.id}?step=theme`);
      } catch {
        if (live) setStage('');
      }
    });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pickedItem = useMemo(() => library.find((i) => i.id === picked) ?? null, [library, picked]);
  const ready = Boolean(text.trim().length >= 200 || picked || (kind === 'youtube' && youtubeId(link)) || (kind === 'pdf' && file));
  const why = text.trim() && text.trim().length < 200 ? t('Paste at least a few paragraphs (200+ characters).') : '';

  const create = async () => {
    setError(null);
    setMade(0);
    try {
      let contentId: string | undefined;
      let youtubeUrl: string | undefined;
      if (text.trim().length >= 200) {
        setStage(t('Saving your text…'));
        const firstLine = text.trim().split('\n')[0]!.slice(0, 120);
        contentId = (await saveText(firstLine, text.trim())).id;
      } else if (picked) {
        contentId = picked;
      } else if (kind === 'youtube') {
        const id = youtubeId(link);
        if (!id) throw new Error(t('That doesn’t look like a YouTube link.'));
        youtubeUrl = `https://www.youtube.com/watch?v=${id}`;
      } else if (file) {
        setStage(t('Reading the PDF…'));
        const saved = await saveWebPdf(file);
        const pdf = await extractWebPdf(saved.bytes, (d, tot) => setStage(t('Reading page {done} of {total}…', { done: d, total: tot })));
        const item = await savePdf({ fileName: file.name, title: pdf.title || file.name.replace(/\.pdf$/i, ''), fileSha256: saved.id, pages: pdf.pages, outline: pdf.outline });
        contentId = item.id;
      }
      setStage(t('Planning your slides…'));
      let saved: SavedDeck = await streamDeck(
        { contentId, youtubeUrl, length, language, theme: null, instructions },
        { onJob: (_id, n) => { if (n) setTotal(n); }, onStage: (m) => setStage(serverStage(m)), onSlide: (i) => { setMade(i + 1); setStage(t('Writing slide {n}…', { n: i + 1 })); } },
      );
      if (kit.name.trim() || kit.org.trim() || kit.logo || kit.accent) {
        setStage(t('Adding your logo and details…'));
        saved = await saveDeck(saved, applyBrandKit(saved.deck, kit));
      }
      navigate(`/slides/${saved.id}?step=theme`);
    } catch (cause) {
      setError(cause);
      setStage('');
    }
  };

  const busy = Boolean(stage);
  return (
    <main className="main glow-tr-bl">
      <div className="page">
        <div className="row" style={{ alignItems: 'center', gap: 32 }}>
          <div className="grow" style={{ flex: '1 1 420px', gap: 12 }}>
            <h1 className="page-title">{t("Make slides from anything")}<span className="dot">.</span></h1>
            <p className="page-lede">{t("Paste your text or pick a video or PDF. You choose from 10 themes next, then present or download.")}</p>
          </div>
          <div className="fan" ref={fanRef} aria-hidden="true">
            {(['editorial', 'aurora', 'bold'] as const).map((t, i) => (
              <div key={t} style={{ left: i * 50, top: 26 - i * 12, transform: `rotate(${-8 + i * 7}deg)`, zIndex: i }}><SlideFrame deck={SAMPLE} index={0} width={200} theme={t} /></div>
            ))}
          </div>
        </div>

        <section className="form-card" aria-label={t("Create slides")}>
          <div className="or-split">
            <div className="col">
              <label className="field" htmlFor="paste"><b style={{ color: 'var(--ink)', fontSize: 14 }}>{t("Paste your text")}</b></label>
              <textarea id="paste" className="textarea" rows={9} placeholder={t("Lecture notes, an article, a chapter…")} value={text} onChange={(e) => { setText(e.target.value); if (e.target.value) setPicked(null); }} disabled={busy} />
              <small style={{ color: why ? 'var(--red-ink)' : 'var(--muted-2)' }}>{why || t('{n} characters', { n: formatNumber(text.trim().length) })}</small>
            </div>
            <div className="or-mark"><i />{t("OR")}<i /></div>
            <div className="col">
              <b style={{ fontSize: 14 }}>{t("From YouTube or a PDF")}</b>
              <div className="mini-omni">
                <SourcePicker value={kind} onChange={(k) => { setKind(k === 'web' ? 'youtube' : k); setPicked(null); }} only={['youtube', 'pdf']} />
                {kind === 'youtube' ? (
                  <>
                    <label className="sr-only" htmlFor="slides-link">{t("YouTube link")}</label>
                    <input id="slides-link" placeholder={t("Paste a YouTube link…")} value={link} onChange={(e) => { setLink(e.target.value); setPicked(null); setText(''); }} disabled={busy} />
                  </>
                ) : (
                  <button type="button" className="btn" style={{ flex: 1, height: 40, border: 0, justifyContent: 'flex-start', background: 'transparent' }} onClick={() => fileRef.current?.click()} disabled={busy}>
                    {file ? <><PdfMark size={18} />{file.name}</> : <><IconUpload size={16} />{t("Choose a PDF")}</>}
                  </button>
                )}
                <input ref={fileRef} type="file" accept="application/pdf,.pdf" hidden onChange={(e) => { setFile(e.target.files?.[0] ?? null); setPicked(null); setText(''); }} />
              </div>
              <span style={{ fontSize: 12.5, color: 'var(--muted-2)', marginTop: 8 }}>{t("Or pick from your library")}</span>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {presetContent && !pickedItem && picked === presetContent && (
                  <button className="pick-row on" onClick={() => setPicked(null)}><span className="t">{t("The item you just opened")}</span><IconCheck size={16} style={{ color: 'var(--blue)' }} /></button>
                )}
                {library.length === 0 && !presetContent && <span style={{ fontSize: 13, color: 'var(--muted-2)' }}>{t("Nothing saved yet.")}</span>}
                {library.slice(0, 5).map((it) => (
                  <button key={it.id} className={`pick-row${picked === it.id ? ' on' : ''}`} onClick={() => { setPicked(picked === it.id ? null : it.id); setText(''); setLink(''); setFile(null); }} disabled={busy}>
                    <SourceBadge type={it.source_type} /><span className="t">{it.title}</span>{picked === it.id && <IconCheck size={16} style={{ color: 'var(--blue)' }} />}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="divider" />
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div>
              <b>{t("Make it yours")} <span style={{ fontWeight: 400, color: 'var(--muted-2)' }}>{t('optional')}</span></b>
              <p className="form-hint">{t("The first slide introduces you and your organization, and your logo and color go on every slide. We remember these for next time.")}</p>
            </div>
            <BrandFields kit={kit} onChange={setKit} disabled={busy} />
          </div>

          <div className="divider" />
          <label className="field" htmlFor="deck-wishes">
            <b style={{ color: 'var(--ink)', fontSize: 14 }}>{t("Instructions for the AI")} <span style={{ fontWeight: 400, color: 'var(--muted-2)' }}>{t('optional')}</span></b>
            <textarea id="deck-wishes" className="textarea" rows={3} maxLength={600} value={instructions} onChange={(e) => setInstructions(e.target.value)} disabled={busy}
              placeholder={t("For example: it’s for first-year students, keep it simple. Focus on the practical steps. End with a slide of exam tips.")} />
            <small style={{ color: 'var(--muted-2)' }}>{t('Who it’s for, what to focus on, the tone.')} {instructions.length > 450 ? t('{n} characters left', { n: 600 - instructions.length }) : ''}</small>
          </label>

          <div className="row">
            <div className="seg" role="group" aria-label={t("Length")} style={{ flex: '0 1 380px' }}>
              {LENGTHS.map((l) => <button key={l} aria-pressed={length === l} onClick={() => setLength(l)} disabled={busy}>{l === 'short' ? t('Short') : l === 'standard' ? t('Standard') : t('Detailed')} · {LENGTH_SLIDES[l]}</button>)}
            </div>
            <label className="sr-only" htmlFor="slides-lang">{t("Language")}</label>
            <select id="slides-lang" className="select" value={language} onChange={(e) => setLanguage(e.target.value as OutputLanguage)} disabled={busy} style={{ height: 46 }}>
              {LANGUAGES.map((l) => <option key={l.id} value={l.id}>{t('Language: {name}', { name: l.label })}</option>)}
            </select>
            <button className="btn primary lg" style={{ marginLeft: 'auto' }} onClick={() => void create()} disabled={!ready || busy}>
              {busy ? <span className="spinner" /> : null}{t('Create slides')}<CostTag action="slides" chars={text.trim().length >= 200 ? text.length : undefined} /><IconArrowRight size={18} />
            </button>
          </div>
          {busy && <SlideProgress stage={stage} made={made} total={total ?? LENGTH_SLIDES[length]} />}
          <ErrorNote error={error} />
        </section>
        <YourDecks />
      </div>
    </main>
  );
}

/** How far the deck is: reading the source first, then one step per slide written. */
function SlideProgress({ stage, made, total }: { stage: string; made: number; total: number }) {
  const share = made > 0 ? 12 + 83 * Math.min(made / total, 1) : stage === t('Planning your slides…') ? 8 : 4;
  const pct = Math.round(Math.min(share, 98));
  return (
    <div className="deck-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={stage}>
      <div className="deck-progress-head"><span>{stage}</span><b>{made > 0 ? t('{done} of about {total} slides', { done: made, total }) : `${pct}%`}</b></div>
      <div className="deck-progress-track"><span style={{ width: `${pct}%` }} /></div>
    </div>
  );
}

/** Every deck made before, newest first, so they can be found again from here. */
function YourDecks() {
  const [decks, setDecks] = useState<SavedDeck[] | null>(null);
  useEffect(() => { listAllDecks().then(setDecks).catch(() => setDecks([])); }, []);
  if (!decks || decks.length === 0) return null;
  return (
    <section style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div>
        <h2 style={{ margin: 0, fontFamily: 'var(--display)', fontSize: 24, letterSpacing: '-0.02em' }}>{t('Your slides')}</h2>
        <p style={{ margin: '6px 0 0', color: 'var(--muted-2)', fontSize: 13.5 }}>{t('Every deck you made, newest first. Each is also in the Slides tab of its video or PDF.')}</p>
      </div>
      <DeckList decks={decks} showSource />
    </section>
  );
}
