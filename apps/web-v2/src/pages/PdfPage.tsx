import { SummaryStart } from '../components/SummaryStart';
import { EXTENSION_LIVE } from '../lib/supabase';
import { t } from '../i18n';
import { itemChars } from '../lib/credits';
import * as pdfjs from 'pdfjs-dist';
import '../styles/pdf-text-layer.css';
import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react';
import { StudyPanel, type AskRequest, type NoteDraft, type PanelTab, type SummaryState } from '../components/StudyPanel';
import { ExportDialog } from '../components/ExportDialog';
import { RecentItems } from '../components/RecentItems';
import { SelectionMenu, type HighlightColor } from '../components/SelectionMenu';
import { IconBoard, IconCheck, IconCloud, IconStar, IconCards, IconChat, IconDownload, IconHighlight, IconPen, IconQuiz, IconRefresh, IconExpand, IconSlides, IconSummary, IconUpload, IconX, PdfMark } from '../components/icons';
import { Markdown } from '../components/Markdown';
import { ErrorNote, Modal, Skeleton, Stage, toast } from '../components/ui';
import {
  ApiError, createHighlight, downloadPdfFile, draftPassageNote, getBillingMe, getItem, uploadPdfFile, type BillingMe, getPreferences, savePdf, streamPassage, streamPdfSummary,
  type Highlight, type ItemDetail, type Note,
} from '../lib/api';
import { extractWebPdf } from '../lib/pdf-extract';
import { fixVisualArabic } from '../lib/rtl-text';
import { readWebPdfBytes, saveWebPdf, saveWebPdfBytes } from '../lib/pdf-store';
import { Link, useRouter } from '../lib/router';

export function PdfPage({ pdfId }: { pdfId?: string }) {
  if (!pdfId) return <PdfUpload />;
  return <PdfWorkspace pdfId={pdfId} />;
}

/** Reads the file in the browser, keeps it on this device, saves its text to the library. */
async function importPdf(file: File, onStage: (s: string) => void): Promise<string> {
  onStage(t('Opening the file…'));
  const saved = await saveWebPdf(file);
  onStage(t('Reading the pages…'));
  const text = await extractWebPdf(saved.bytes, (done, total) => onStage(t('Reading page {done} of {total}…', { done, total })));
  if (!text.pages.some((p) => p.trim())) throw new Error((EXTENSION_LIVE ? t('This PDF has no text to read (it may be a scan). Scanned PDFs work in the extension for now.') : t('This PDF has no text to read (it may be a scan). Reading scanned PDFs is coming soon.')));
  onStage(t('Saving to your library…'));
  const title = text.title || file.name.replace(/\.pdf$/i, '') || 'PDF';
  await savePdf({ fileName: file.name, title, fileSha256: saved.id, pages: text.pages, outline: text.outline });
  return saved.id;
}

function useDrop(onFile: (f: File) => void) {
  const [over, setOver] = useState(false);
  return {
    over,
    props: {
      onDragOver: (e: DragEvent) => { e.preventDefault(); setOver(true); },
      onDragLeave: () => setOver(false),
      onDrop: (e: DragEvent) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files[0]; if (f) onFile(f); },
    },
  };
}

function PdfUpload() {
  const { navigate } = useRouter();
  const [stage, setStage] = useState('');
  const [error, setError] = useState<unknown>(null);
  const input = useRef<HTMLInputElement>(null);
  const take = async (file: File) => {
    if (stage) return;
    setError(null);
    try {
      const id = await importPdf(file, setStage);
      navigate(`/pdf/${id}`);
    } catch (cause) {
      setError(cause);
      setStage('');
    }
  };
  const drop = useDrop((f) => void take(f));
  return (
    <main className="main glow-tr-bl">
      <div className="page" style={{ minHeight: '100vh' }}>
        <div>
          <h1 className="page-title">{t("Study a PDF")}</h1>
          <p className="page-lede" style={{ marginTop: 12 }}>{t("Read it here, highlight, ask about any passage, and get a summary of the whole thing. On paid plans the file is kept privately in your account, so it opens on any device.")}</p>
        </div>
        <ErrorNote error={error} />
        <div className={`dropzone${drop.over ? ' over' : ''}`} {...drop.props}>
          <PdfMark size={46} />
          {stage ? (
            <Stage text={stage} />
          ) : (
            <>
              <h3>{t("Drop a PDF here")}</h3>
              <p>{t("Up to 150 MB and 2,000 pages")}</p>
              <button className="btn primary lg" onClick={() => input.current?.click()}><IconUpload size={18} />{t("Choose a file")}</button>
            </>
          )}
          <input ref={input} type="file" accept="application/pdf,.pdf" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void take(f); e.target.value = ''; }} />
        </div>
        <RecentItems kind="pdf" />
      </div>
    </main>
  );
}

type Doc = Awaited<ReturnType<typeof pdfjs.getDocument>['promise']>;
type Sel = { text: string; x: number; y: number; bottom: number };

function PdfWorkspace({ pdfId }: { pdfId: string }) {
  const { navigate } = useRouter();
  const [doc, setDoc] = useState<Doc | null>(null);
  const [missing, setMissing] = useState(false);
  // Where the file itself lives: only this browser, or also the user's account.
  const [cloud, setCloud] = useState<'checking' | 'downloading' | 'local' | 'saving' | 'saved' | 'failed'>('checking');
  const [notice, setNotice] = useState<null | 'local' | { full: string }>(null);
  const [billing, setBilling] = useState<BillingMe | null>(null);
  const bytesRef = useRef<ArrayBuffer | null>(null);
  const [item, setItem] = useState<ItemDetail | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const [highlights, setHighlights] = useState<Highlight[]>([]);
  const [tab, setTab] = useState<PanelTab>(() => linkedTab() ?? 'summary');
  const [summary, setSummary] = useState<SummaryState>({ text: '', busy: false, stage: '', error: null });
  const [zoom, setZoom] = useState(1);
  // Focus: the study panel steps aside and the pages take the whole width.
  const [focus, setFocus] = useState(false);
  useEffect(() => {
    if (!focus) return;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('.modal')) setFocus(false); };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [focus]);
  const [page, setPage] = useState(1);
  const [sel, setSel] = useState<Sel | null>(null);
  const [passage, setPassage] = useState<{ text: string; answer: string; busy: boolean; error: unknown } | null>(null);
  const [type, setType] = useState<'quick' | 'detailed'>('detailed');
  const [ask, setAsk] = useState<AskRequest>(null);
  const [noteDraft, setNoteDraft] = useState<NoteDraft>(null);
  const [exporting, setExporting] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  const detailRef = useRef<ItemDetail | null>(null);
  useEffect(() => { getBillingMe().then(setBilling).catch(() => undefined); }, []);
  const deviceOnlyPlan = billing ? billing.plan.id === 'free' || billing.plan.id === 'trial' : false;
  const planLabel = billing ? t('{plan} plan', { plan: billing.plan.name }) : '';

  // Once the pages are open: paid plans keep the file in the account right away; Free and the
  // trial keep it in this browser only, and are told so the first time they open it.
  useEffect(() => {
    if (!doc || !item || !billing) return;
    if (item.has_cloud_file) { setCloud('saved'); return; }
    if (deviceOnlyPlan || !item.cloud_storage_configured) {
      setCloud('local');
      const key = `noetix.v2.pdfLocalNotice.${pdfId}`;
      if (deviceOnlyPlan && !localStorage.getItem(key)) { localStorage.setItem(key, '1'); setNotice('local'); }
      return;
    }
    void saveToAccount();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, item?.id, billing]);

  const saveToAccount = async () => {
    const bytes = bytesRef.current;
    if (!bytes) return;
    setCloud('saving');
    try {
      await uploadPdfFile(pdfId, bytes);
      setCloud('saved');
      setItem((it) => (it ? { ...it, has_cloud_file: true } : it));
    } catch (cause) {
      setCloud('failed');
      if (cause instanceof ApiError && cause.isBilling) setNotice({ full: cause.message });
    }
  };

  useEffect(() => {
    let cancelled = false;
    let loaded: Doc | null = null;
    (async () => {
      try {
        const [detail, prefs] = await Promise.all([getItem('pdf', pdfId), getPreferences().catch(() => null)]);
        if (cancelled) return;
        detailRef.current = detail;
        setItem(detail);
        setNotes(detail.notes);
        setHighlights(detail.highlights);
        if (detail.summary?.text) setSummary((s) => ({ ...s, text: detail.summary!.text }));
        if (prefs) setType(prefs.webpage_summary_type);
      } catch (cause) {
        if (!cancelled) setError(cause);
      }
      let bytes = await readWebPdfBytes(pdfId).catch(() => null);
      if (cancelled) return;
      if (!bytes && detailRef.current?.has_cloud_file) {
        setCloud('downloading');
        bytes = await downloadPdfFile(pdfId).catch(() => null);
        if (cancelled) return;
        if (bytes) await saveWebPdfBytes(pdfId, `${detailRef.current.title || 'document'}.pdf`, bytes.slice(0)).catch(() => undefined);
      }
      if (!bytes) { setMissing(true); return; }
      bytesRef.current = bytes.slice(0);
      loaded = await pdfjs.getDocument({ data: new Uint8Array(bytes), cMapUrl: '/pdfjs/cmaps/', cMapPacked: true, standardFontDataUrl: '/pdfjs/standard_fonts/', useWasm: false }).promise;
      if (!cancelled) setDoc(loaded);
    })().catch((cause) => { if (!cancelled) setError(cause); });
    return () => { cancelled = true; void loaded?.destroy(); };
  }, [pdfId]);

  // The selection toolbar follows what is selected inside the pages.
  useEffect(() => {
    const onUp = () => {
      const s = window.getSelection();
      const text = fixVisualArabic(s?.toString().trim() ?? '');
      if (!s || !text || !scrollRef.current?.contains(s.anchorNode)) { setSel(null); return; }
      const r = s.getRangeAt(0).getBoundingClientRect();
      setSel({ text, x: r.left + r.width / 2, y: r.top, bottom: r.bottom });
    };
    document.addEventListener('mouseup', onUp);
    document.addEventListener('keyup', onUp);
    return () => { document.removeEventListener('mouseup', onUp); document.removeEventListener('keyup', onUp); };
  }, []);

  const summarize = async (force: boolean, t = type) => {
    if (!item) return;
    setType(t);
    setTab('summary');
    setSummary({ text: '', busy: true, stage: 'Reading the PDF…', error: null });
    try {
      await streamPdfSummary(item.id, t, { onDelta: (d) => setSummary((s) => ({ ...s, text: s.text + d })), onStage: (m) => setSummary((s) => ({ ...s, stage: m })) }, force);
      setSummary((s) => ({ ...s, busy: false }));
    } catch (cause) {
      setSummary((s) => ({ ...s, busy: false, error: cause }));
    }
  };

  const act = async (kind: 'highlight' | 'note' | 'explain' | 'ask', color: HighlightColor = 'yellow') => {
    if (!sel || !item) return;
    const text = sel.text;
    setSel(null);
    window.getSelection()?.removeAllRanges();
    try {
      if (kind === 'highlight') {
        const h = await createHighlight(item.id, text, {}, color);
        setHighlights((list) => [h, ...list]);
        toast('Highlighted. It’s saved in your library.');
      } else if (kind === 'note') {
        setTab('notes');
        setNoteDraft({ id: Date.now(), quote: text, at: null });
      } else if (kind === 'ask') {
        setTab('chat');
        setAsk({ id: Date.now(), text: t('About this passage: “{text}”\n\nWhat does it mean, and why does it matter here?', { text: text.length > 600 ? `${text.slice(0, 600)}…` : text }) });
      } else {
        setPassage({ text, answer: '', busy: true, error: null });
        await streamPassage(item.id, text, { onDelta: (d) => setPassage((p) => (p ? { ...p, answer: p.answer + d } : p)) });
        setPassage((p) => (p ? { ...p, busy: false } : p));
      }
    } catch (cause) {
      if (kind === 'explain') setPassage((p) => (p ? { ...p, busy: false, error: cause } : p));
      else setError(cause);
    }
  };

  const onReplace = async (file: File) => {
    try {
      const bytes = await file.arrayBuffer();
      const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) => b.toString(16).padStart(2, '0')).join('');
      if (hash !== pdfId) { setError(new Error(t('That’s a different file from the one saved here.'))); return; }
      await saveWebPdfBytes(pdfId, file.name, bytes);
      window.location.reload();
    } catch (cause) {
      setError(cause);
    }
  };
  const drop = useDrop((f) => void onReplace(f));
  const pickRef = useRef<HTMLInputElement>(null);

  // The current page is the first one whose bottom is below the top of the viewer.
  const onScroll = () => {
    const box = scrollRef.current;
    if (!box) return;
    const top = box.getBoundingClientRect().top + 40;
    for (const el of box.querySelectorAll<HTMLElement>('[data-page]')) {
      if (el.getBoundingClientRect().bottom > top) { setPage(Number(el.dataset.page)); return; }
    }
  };

  const total = doc?.numPages ?? item?.page_count ?? 0;
  const goTo = (n: number) => {
    const el = scrollRef.current?.querySelector<HTMLElement>(`[data-page="${n}"]`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const clip = (t: string) => (t.length > 600 ? `${t.slice(0, 600)}…` : t);
  const askAbout = (text: string) => { setTab('chat'); setAsk({ id: Date.now(), text: t('About this passage: “{text}”\n\nWhat does it mean, and why does it matter here?', { text: clip(text) }) }); };
  const noteAbout = (text: string) => { setTab('notes'); setNoteDraft({ id: Date.now(), quote: text, at: null }); };
  /** Finds the page a highlight is on, by its first words, and scrolls there. */
  const showHighlight = async (h: Highlight) => {
    if (!doc) return;
    const squash = (t: string) => t.replace(/\s+/g, '').toLowerCase();
    const needle = squash(h.selected_text).slice(0, 60);
    for (let n = 1; n <= doc.numPages; n++) {
      const tc = await (await doc.getPage(n)).getTextContent();
      const text = squash(tc.items.map((i) => ('str' in i ? i.str : '')).join(''));
      if (text.includes(needle) || squash(fixVisualArabic(tc.items.map((i) => ('str' in i ? i.str : '')).join(''))).includes(needle)) { goTo(n); return; }
    }
    toast('Couldn’t find that passage in the pages.');
  };

  return (
    <main className={`main glow-tr workspace${focus ? ' pdf-focus' : ''}`}>
      <div className="crumbs">
        <Link to="/pdf">{t("PDF")}</Link><span style={{ color: 'var(--muted-2)' }}>/</span>
        <h1 title={item?.title}>{item?.title || t('Opening…')}</h1>
      </div>
      <div className="toolbar" role="toolbar" aria-label={t("Study tools")}>
        <button type="button" className={`chip${tab === 'summary' ? ' on' : ''}`} disabled={!item} onClick={() => { if (summary.text || summary.busy) setTab('summary'); else void summarize(false); }} title={t("Summarize")} aria-label={t("Summarize")}><IconSummary size={16} /><span className="lbl">{t("Summarize")}</span></button>
        <button type="button" className={`chip${tab === 'notes' ? ' on' : ''}`} disabled={!item} onClick={() => { setTab('notes'); window.setTimeout(() => document.getElementById('note-input')?.focus(), 30); }} title={t("Take a note")} aria-label={t("Take a note")}><IconPen size={16} /><span className="lbl">{t("Take a note")}</span></button>
        <button type="button" className={`chip${tab === 'highlights' ? ' on' : ''}`} disabled={!item} onClick={() => setTab('highlights')} title={t("Highlights")} aria-label={t("Highlights")}><IconHighlight size={16} /><span className="lbl">{t("Highlights")}</span></button>
        <button type="button" className={`chip${tab === 'chat' ? ' on' : ''}`} disabled={!item} onClick={() => { setTab('chat'); window.setTimeout(() => document.getElementById('chat-input')?.focus(), 30); }} title={t("Ask")} aria-label={t("Ask")}><IconChat size={16} /><span className="lbl">{t("Ask")}</span></button>
        <button type="button" className={`chip${tab === 'quiz' ? ' on' : ''}`} disabled={!item} onClick={() => setTab('quiz')} title={t("Quiz")} aria-label={t("Quiz")}><IconQuiz size={16} /><span className="lbl">{t("Quiz")}</span></button>
        <button type="button" className={`chip${tab === 'cards' ? ' on' : ''}`} disabled={!item} onClick={() => setTab('cards')} title={t("Flashcards")} aria-label={t("Flashcards")}><IconCards size={16} /><span className="lbl">{t("Flashcards")}</span></button>
        <button className="btn" style={{ marginLeft: 'auto' }} disabled={!item} onClick={() => setExporting(true)}><IconDownload size={16} />{t("Export")}</button>
        <button className="btn" disabled={!item} onClick={() => item && navigate(`/board?content=${item.id}`)}><IconBoard size={16} />{t("Whiteboard")}</button>
        <button className="btn primary" disabled={!item} onClick={() => item && navigate(`/slides?content=${item.id}`)}><IconSlides size={16} />{t("Make slides")}</button>
      </div>
      <div className="ws">
        <div className="ws-left">
          <ErrorNote error={error} />
          {missing ? (
            <div className={`dropzone${drop.over ? ' over' : ''}`} {...drop.props}>
              <PdfMark size={46} />
              <h3>{t("This PDF isn’t on this device")}</h3>
              <p>{t('Your summary, notes, highlights and chat are all saved.')} {deviceOnlyPlan ? t('On the {plan} the file itself stays in the browser you opened it in, so add the same file again to read the pages here.', { plan: planLabel }) : t('To read the pages here, drop the same file again.')}</p>
              <button className="btn primary" onClick={() => pickRef.current?.click()}><IconUpload size={17} />{t("Choose the file")}</button>
              {deviceOnlyPlan && <Link to="/pricing" className="cloud-up"><IconStar size={15} />{t("Keep your PDFs on every device with a paid plan")}</Link>}
              <input ref={pickRef} type="file" accept="application/pdf,.pdf" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void onReplace(f); }} />
            </div>
          ) : (
            <section className="pdf-viewer" aria-label={t("PDF pages")}>
              <div className="pdf-bar">
                <span style={{ fontSize: 13, color: 'var(--muted)' }}>{t("Page")}</span>
                <input className="input" style={{ width: 64, height: 32, textAlign: 'center' }} aria-label={t("Go to page")} value={page} onChange={(e) => setPage(Number(e.target.value.replace(/\D/g, '')) || 1)} onKeyDown={(e) => { if (e.key === 'Enter') goTo(page); }} />
                <span style={{ fontSize: 13, color: 'var(--muted)' }}>{t('of {n}', { n: total || '…' })}</span>
                <CloudBadge state={cloud} onLocal={() => setNotice('local')} onRetry={() => void saveToAccount()} />
                <div className="end">
                  <div className="zoom-group" role="group" aria-label={t("Zoom")}>
                    <button className="icon-btn sm" aria-label={t("Zoom out")} onClick={() => setZoom((z) => Math.max(0.5, +(z - 0.1).toFixed(2)))}>−</button>
                    <button className="zoom-val" onClick={() => setZoom(1)} title={t("Fit to width")}>{zoom === 1 ? t('Fit width') : `${Math.round(zoom * 100)}%`}</button>
                    <button className="icon-btn sm" aria-label={t("Zoom in")} onClick={() => setZoom((z) => Math.min(3, +(z + 0.1).toFixed(2)))}>+</button>
                  </div>
                  <button className={`chip sm${focus ? ' on' : ''}`} onClick={() => setFocus(!focus)} aria-pressed={focus} title={focus ? t('Show the study panel (Esc)') : t('Hide the study panel and read wide')}>
                    {focus ? <IconX size={14} /> : <IconExpand size={14} />}{focus ? t('Exit focus') : t('Focus')}
                  </button>
                </div>
              </div>
              <div className="pdf-scroll" ref={scrollRef} onScroll={onScroll}>
                {!doc && !error && <Stage text="Opening the pages…" />}
                {doc && <Pages doc={doc} zoom={zoom} />}
              </div>
            </section>
          )}
          {passage && (
            <section className="card" style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 10 }} aria-live="polite">
              <div className="row"><b className="grow">{t("About the passage you picked")}</b><button className="btn" style={{ height: 32 }} onClick={() => setPassage(null)}>{t("Close")}</button></div>
              <div style={{ fontSize: 13, color: 'var(--muted-2)', borderLeft: '3px solid var(--blue-line)', paddingLeft: 10 }}>{passage.text.slice(0, 400)}{passage.text.length > 400 ? '…' : ''}</div>
              <ErrorNote error={passage.error} />
              {passage.answer ? <Markdown text={passage.answer} /> : passage.busy && <Stage text="Explaining…" />}
            </section>
          )}
        </div>
        <StudyPanel
          item={item}
          tab={tab}
          onTab={setTab}
          sourceWord="PDF"
          notes={notes}
          onNotes={setNotes}
          onDraftAbout={async (text) => (item ? (await draftPassageNote(item.id, text)).body : '')}
          ask={ask}
          onMakeSlides={() => item && navigate(`/slides?content=${item.id}`)}
          onMakeBoard={() => item && navigate(`/board?content=${item.id}`)}
          noteDraft={noteDraft}
          highlights={highlights}
          onHighlights={setHighlights}
          onShowHighlight={(h) => void showHighlight(h)}
          onAskAbout={(t) => askAbout(t)}
          onNoteAbout={(t) => noteAbout(t)}
          summary={summary}
          summaryTools={!summary.busy && (
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <div className="chips tight">{(['quick', 'detailed'] as const).map((k) => <button key={k} className={`chip sm${type === k ? ' on' : ''}`} onClick={() => void summarize(true, k)}>{k === 'quick' ? t('Quick') : t('Detailed')}</button>)}</div>
              <button className="icon-btn sm" aria-label={t("Write the summary again")} title={t("Write it again")} onClick={() => void summarize(true)}><IconRefresh size={15} /></button>
            </div>
          )}
          summaryEmpty={!item ? <Skeleton shape="text" count={4} /> : (
            <SummaryStart
              title={t("Summarize this PDF")}
              text={t("The main ideas, chapter by chapter, with page numbers.")}
              styles={[
                { id: 'quick' as const, label: t('Quick'), hint: t('The main ideas in brief') },
                { id: 'detailed' as const, label: t('Detailed'), hint: t('Chapter by chapter, with page numbers') },
              ]}
              initial="detailed"
              chars={itemChars(item)}
              onStart={(style) => void summarize(false, style)}
            />
          )}
        />
      </div>
      {notice === 'local' && (
        <Modal title={t("This PDF is saved on this device only")} onClose={() => setNotice(null)}>
          <div className="cloud-note">
            <div className="cloud-note-icon"><IconCloud size={26} /></div>
            <p>{t('On the {plan}, the file itself isn’t kept in your account. It stays in this browser.', { plan: planLabel || t('Free plan') })}</p>
            <ul>
              <li><IconCheck size={15} /><span>{t('Your summary, notes, highlights and chat are saved and open anywhere.')}</span></li>
              <li><IconX size={15} /><span>{t('On another device, or if you clear this browser, you’ll need to add the same PDF again to read the pages.')}</span></li>
            </ul>
            <div className="cloud-note-pro"><IconStar size={16} /><span>{t("On paid plans the PDF is saved to your account as soon as you open it, so everything is there on any device.")}</span></div>
            <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
              <Link to="/pricing" className="btn">{t("See plans")}</Link>
              <button className="btn primary" autoFocus onClick={() => setNotice(null)}>{t("OK, got it")}</button>
            </div>
          </div>
        </Modal>
      )}
      {notice && typeof notice === 'object' && (
        <Modal title={t("Your PDF storage is full")} onClose={() => setNotice(null)}>
          <div className="cloud-note">
            <div className="cloud-note-icon warn"><IconCloud size={26} /></div>
            <p>{notice.full}</p>
            <p className="muted">This PDF still works here; it just isn’t saved to your account yet. Get more storage, or delete PDFs you no longer need from your library, then press “Save to account”.</p>
            <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
              <button className="btn" onClick={() => setNotice(null)}>{t("Keep it on this device")}</button>
              <Link to="/pricing" className="btn primary"><IconStar size={15} />{t("Get more storage")}</Link>
            </div>
          </div>
        </Modal>
      )}
      {exporting && item && <ExportDialog item={item} title={item.title} summary={summary.text} notes={notes} highlights={highlights} onClose={() => setExporting(false)} />}
      {sel && (
        <SelectionMenu
          x={sel.x} y={sel.y} bottom={sel.bottom}
          label={t('Page {n}', { n: page })}
          onAsk={() => void act('ask')}
          onExplain={() => void act('explain')}
          onNote={() => void act('note')}
          onHighlight={(c) => void act('highlight', c)}
        />
      )}
    </main>
  );
}

/** Every page as a placeholder of the right size; canvas and text are drawn when it nears the screen. */
function Pages({ doc, zoom }: { doc: Doc; zoom: number }) {
  const [sizes, setSizes] = useState<{ w: number; h: number }[]>([]);
  const [base, setBase] = useState(1);
  const hostRef = useRef<HTMLDivElement>(null);

  // At 100% a page fills the viewer's width (up to a comfortable reading size), and keeps
  // filling it as the window or the study panel is resized.
  useEffect(() => {
    const box = hostRef.current?.parentElement;
    if (!box || !sizes.length) return;
    const pageW = Math.max(...sizes.map((x) => x.w));
    let t = 0;
    const fit = () => {
      const avail = Math.min(1200, box.clientWidth - 28);
      // Steps of 2% so a small resize doesn't redraw every page.
      const next = Math.round((avail / pageW) * 50) / 50;
      setBase((b) => (Math.abs(b - next) >= 0.02 ? next : b));
    };
    fit();
    const ro = new ResizeObserver(() => { window.clearTimeout(t); t = window.setTimeout(fit, 120); });
    ro.observe(box);
    return () => { ro.disconnect(); window.clearTimeout(t); };
  }, [sizes]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const first = await doc.getPage(1);
      // Pages are usually one size; read them all only for small files.
      const list: { w: number; h: number }[] = [];
      for (let i = 1; i <= doc.numPages; i++) {
        if (doc.numPages > 60 && i > 1) { list.push(list[0]!); continue; }
        const p = i === 1 ? first : await doc.getPage(i);
        const v = p.getViewport({ scale: 1 });
        list.push({ w: v.width, h: v.height });
      }
      if (!cancelled) setSizes(list);
    })();
    return () => { cancelled = true; };
  }, [doc]);

  const scale = base * zoom;
  return (
    <div ref={hostRef} style={{ display: 'contents' }}>
      {sizes.map((s, i) => <Page key={`${i}-${scale}`} doc={doc} number={i + 1} width={s.w * scale} height={s.h * scale} scale={scale} />)}
    </div>
  );
}

function Page({ doc, number, width, height, scale }: { doc: Doc; number: number; width: number; height: number; scale: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (e.isIntersecting) setNear(true);
      }
    }, { rootMargin: '600px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const draw = useCallback(async (el: HTMLDivElement, signal: { cancelled: boolean }) => {
    const page = await doc.getPage(number);
    if (signal.cancelled) return;
    const viewport = page.getViewport({ scale });
    const ratio = window.devicePixelRatio || 1;
    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(viewport.width * ratio);
    canvas.height = Math.floor(viewport.height * ratio);
    canvas.style.width = `${viewport.width}px`;
    canvas.style.height = `${viewport.height}px`;
    const textDiv = document.createElement('div');
    textDiv.className = 'textLayer';
    el.replaceChildren(canvas, textDiv);
    await page.render({ canvas, viewport, transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : undefined }).promise;
    if (signal.cancelled) return;
    await new pdfjs.TextLayer({ textContentSource: page.streamTextContent(), container: textDiv, viewport }).render();
  }, [doc, number, scale]);

  useEffect(() => {
    if (!near || !ref.current) return;
    const signal = { cancelled: false };
    void draw(ref.current, signal).catch(() => undefined);
    return () => { signal.cancelled = true; };
  }, [near, draw]);

  return <div ref={ref} className="pdf-page" data-page={number} style={{ width, height, ['--scale-factor' as string]: scale }} />;
}

/** Where the file is kept, in the PDF bar. */
function CloudBadge({ state, onLocal, onRetry }: { state: string; onLocal: () => void; onRetry: () => void }) {
  if (state === 'checking') return null;
  if (state === 'downloading') return <span className="cloud-badge"><IconCloud size={14} />{t("Opening from your account…")}</span>;
  if (state === 'saving') return <span className="cloud-badge"><IconCloud size={14} />{t("Saving to your account…")}</span>;
  if (state === 'saved') return <span className="cloud-badge ok" title={t("This PDF opens on any device you sign in on")}><IconCheck size={14} />{t("Saved to your account")}</span>;
  if (state === 'failed') return <button className="cloud-badge warn" onClick={onRetry} title={t("Try saving the file again")}><IconCloud size={14} />{t("Not saved · Save to account")}</button>;
  return <button className="cloud-badge local" onClick={onLocal} title={t("Why?")}><IconCloud size={14} />{t("This device only")}</button>;
}

/** `?tab=cards` or `?tab=quiz` (from the Flashcards and Quizzes pages) opens that tab first. */
function linkedTab(): PanelTab | null {
  const tab = new URLSearchParams(window.location.search).get('tab');
  return tab === 'cards' || tab === 'quiz' ? tab : null;
}
