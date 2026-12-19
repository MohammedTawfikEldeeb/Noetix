import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { useCallback, useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { createHighlight, draftPassageNote, type Highlight } from '../../../shared/api/api';
import { StudyPanel, type AskRequest, type NoteDraft, type PanelTab } from '../../../shared/components/StudyPanel';
import { SummaryStart } from '../../../shared/components/SummaryStart';
import { t } from '../../../shared/i18n';
import { Markdown } from '../../../shared/ui/Markdown';
import { SelectionMenu, type HighlightColor } from '../../../shared/ui/SelectionMenu';
import {
  IconCards,
  IconChat,
  IconChevronLeft,
  IconDownload,
  IconExpand,
  IconExternal,
  IconHighlight,
  IconPen,
  IconQuiz,
  IconRefresh,
  IconSettings,
  IconSlides,
  IconSummary,
  IconUpload,
  IconX,
} from '../../../shared/ui/icons';
import { ErrorNote, Skeleton, Stage, Toaster, toast } from '../../../shared/ui/ui';
import { fixVisualArabic } from '../../../shared/utils/rtl-text';
import { openSidePanel } from '../../../shared/utils/side-panel';
import { canonicalUrl, isUploadedPdfUrl, pdfFileName, uploadedPdfId, uploadedPdfUrl } from '../../../shared/utils/url';
import { AccountSettings } from '../../auth/components/AccountSettings';
import { SignInScreen } from '../../auth/components/SignInScreen';
import { useAuthSession } from '../../auth/hooks/useAuthSession';
import { CostTag, WelcomeGift } from '../../credits/components/Credits';
import { itemChars } from '../../credits/services/credits.store';
import { ExportDialog } from '../../exports/components/ExportDialog';
import { HIGHLIGHT_COLORS, type TextAnchor } from '../../highlights/types/highlight.types';
import { usePdfStudy } from '../hooks/usePdfStudy';
import { saveLocalPdf, touchLocalPdf } from '../services/local-pdf.store';
import { hasPdfAccess, requestPdfAccess } from '../services/pdf-access';
import { readPdfBytes } from '../services/pdf-extract';
import { urlAtPage } from '../utils/pdf-text';
import { ReaderPage, type PageSize } from './ReaderPage';
import { highlightsKey, publishHighlights, publishSelection, READER_GOTO_MESSAGE, type PublishedHighlights } from './reader-bridge';
import { buildStream, findSpan } from './text-match';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

type PdfDocument = Awaited<ReturnType<typeof pdfjs.getDocument>['promise']>;
type Painted = PublishedHighlights['items'][number];
type Selected = { text: string; anchor: TextAnchor; x: number; y: number; bottom: number };

const MIN_SCALE = 0.5;
const MAX_SCALE = 3;
const assetUrl = (folder: string) => chrome.runtime.getURL(`/pdfjs/${folder}/` as never);

function paintHighlights(layers: ReadonlyMap<number, HTMLElement>, highlights: readonly Painted[]): void {
  const registry = (CSS as unknown as { highlights?: Map<string, unknown> }).highlights;
  const HighlightClass = (window as unknown as { Highlight?: new (...ranges: Range[]) => unknown }).Highlight;
  if (!registry || !HighlightClass) return;
  const ranges = new Map<HighlightColor, Range[]>();
  for (const layer of layers.values()) {
    const nodes: Text[] = [];
    const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) nodes.push(walker.currentNode as Text);
    const stream = buildStream(nodes.map((node) => node.data));
    for (const item of highlights) {
      const span = findSpan(stream, item.anchor_data ?? { exact: item.selected_text });
      if (!span) continue;
      const range = document.createRange();
      range.setStart(nodes[span.start.chunk]!, span.start.offset);
      range.setEnd(nodes[span.end.chunk]!, span.end.offset);
      ranges.set(item.color, [...(ranges.get(item.color) ?? []), range]);
    }
  }
  for (const color of HIGHLIGHT_COLORS) {
    const list = ranges.get(color);
    if (list) registry.set(`noetix-${color}`, new HighlightClass(...list));
    else registry.delete(`noetix-${color}`);
  }
}

const elementOf = (node: Node | null) => (node instanceof Element ? node : node?.parentElement ?? null);

function readSelection(): Selected | null {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
  const range = selection.getRangeAt(0).cloneRange();
  const layer = elementOf(range.startContainer)?.closest('.textLayer');
  if (!layer) return null;
  const text = fixVisualArabic(selection.toString().replace(/\s*\n\s*/g, ' ').trim()).slice(0, 20_000);
  const rect = range.getBoundingClientRect();
  if (!text || (!rect.width && !rect.height)) return null;
  const before = document.createRange();
  before.selectNodeContents(layer);
  before.setEnd(range.startContainer, range.startOffset);
  const full = layer.textContent ?? '';
  const start = before.toString().length;
  const end = start + range.toString().length;
  return {
    text,
    anchor: {
      exact: text,
      prefix: full.slice(Math.max(0, start - 48), start),
      suffix: layer.contains(range.endContainer) ? full.slice(end, end + 48) : '',
    },
    x: rect.left + rect.width / 2,
    y: rect.top,
    bottom: rect.bottom,
  };
}

const hashPage = () => Number(window.location.hash.match(/page=(\d+)/)?.[1]) || 0;
const clip = (text: string) => (text.length > 600 ? `${text.slice(0, 600)}…` : text);

/**
 * Full-page Noetix PDF reader (`reader.html`), cloned from the web app's `PdfPage` with
 * local PDF storage, OCR for scanned PDFs, CSS Highlight API painting, and the full
 * 7-tab `StudyPanel` on the right.
 */
export function PdfReader({
  src,
  onOpenLibrary,
  onSwitchSource,
}: {
  src: string;
  onOpenLibrary: () => void;
  onSwitchSource: (nextSrc: string) => void;
}) {
  const { session, ready: authReady } = useAuthSession();
  const study = usePdfStudy(src, pdfFileName(src), Boolean(session));

  const [pdf, setPdf] = useState<PdfDocument | null>(null);
  const [pageSize, setPageSize] = useState<PageSize>({ width: 612, height: 792 });
  const [docError, setDocError] = useState('');
  const [needsAccess, setNeedsAccess] = useState(false);
  const [scale, setScale] = useState(1);
  const [current, setCurrent] = useState(1);
  const [pageField, setPageField] = useState('1');
  const [focus, setFocus] = useState(false);
  const [tab, setTab] = useState<PanelTab>('summary');
  const [ask, setAsk] = useState<AskRequest>(null);
  const [noteDraft, setNoteDraft] = useState<NoteDraft>(null);
  const [slidesTrigger, setSlidesTrigger] = useState(0);
  const [passage, setPassage] = useState<{ text: string; answer: string; busy: boolean; error: unknown } | null>(null);
  const [exporting, setExporting] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [selected, setSelected] = useState<Selected | null>(null);
  const [draggingFile, setDraggingFile] = useState(false);

  const layers = useRef(new Map<number, HTMLElement>());
  const scroller = useRef<HTMLDivElement>(null);
  const tabId = useRef<number | undefined>(undefined);
  const pdfRef = useRef<PdfDocument | null>(null);
  const dragDepth = useRef(0);
  const uploaded = isUploadedPdfUrl(src);
  const localId = uploadedPdfId(src);
  const name = pdfFileName(src);

  const repaint = useCallback(() => {
    const list: Painted[] = study.highlights.map((h) => ({
      id: h.id,
      selected_text: h.selected_text,
      color: (h.color as HighlightColor) ?? 'yellow',
      anchor_data: (h.anchor_data as TextAnchor | null) ?? null,
    }));
    paintHighlights(layers.current, list);
  }, [study.highlights]);

  const onText = useCallback(
    (page: number, layer: HTMLElement | null) => {
      if (layer) layers.current.set(page, layer);
      else layers.current.delete(page);
      repaint();
    },
    [repaint],
  );
  useEffect(repaint, [repaint]);

  useEffect(() => {
    if (study.item) void publishHighlights(src, study.highlights);
  }, [study.item, study.highlights, src]);

  useEffect(() => {
    if (!focus) return;
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('.modal')) setFocus(false);
    };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [focus]);

  const goTo = useCallback((page: number, behavior: ScrollBehavior = 'smooth') => {
    scroller.current?.querySelector(`[data-page="${page}"]`)?.scrollIntoView({ block: 'start', behavior });
  }, []);

  const loadDoc = useCallback(async () => {
    setDocError('');
    try {
      if (!(await hasPdfAccess(src))) {
        setNeedsAccess(true);
        return;
      }
      setNeedsAccess(false);
      const bytes = await readPdfBytes(src);
      const opened = await pdfjs.getDocument({
        data: new Uint8Array(bytes),
        cMapUrl: assetUrl('cmaps'),
        cMapPacked: true,
        standardFontDataUrl: assetUrl('standard_fonts'),
        wasmUrl: assetUrl('wasm'),
        useWasm: false,
      }).promise;
      const first = (await opened.getPage(1)).getViewport({ scale: 1 });
      setPageSize({ width: first.width, height: first.height });
      const avail = Math.max(320, (scroller.current?.clientWidth || window.innerWidth * 0.58) - 48);
      setScale(Math.max(MIN_SCALE, Math.min(1.6, avail / first.width)));
      void pdfRef.current?.destroy();
      pdfRef.current = opened;
      setPdf(opened);
      if (localId) void touchLocalPdf(localId, { pageCount: opened.numPages }).catch(() => undefined);
    } catch (failure) {
      setDocError(failure instanceof Error ? failure.message : t('This PDF could not be opened.'));
    }
  }, [src, localId]);

  useEffect(
    () => () => {
      void pdfRef.current?.destroy();
      pdfRef.current = null;
    },
    [],
  );

  useEffect(() => {
    window.document.title = name;
    void chrome.tabs.getCurrent().then((tabInfo) => {
      tabId.current = tabInfo?.id;
    });
    void loadDoc();
  }, [loadDoc, name]);

  useEffect(() => {
    if (!pdf) return;
    const target = hashPage();
    if (target > 1) requestAnimationFrame(() => goTo(target, 'auto'));
  }, [pdf, goTo]);

  // Listen for goto messages and external highlight updates from sidepanel if open.
  useEffect(() => {
    const key = highlightsKey(src);
    const onStorage = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'session' && changes[key]?.newValue) {
        const published = changes[key].newValue as PublishedHighlights;
        if (published?.items) paintHighlights(layers.current, published.items);
      }
    };
    const onMessage = (message: { type?: string; src?: string; page?: number }) => {
      if (message?.type !== READER_GOTO_MESSAGE || !message.src || !message.page) return;
      if (canonicalUrl(message.src) === canonicalUrl(src)) goTo(message.page, 'smooth');
    };
    chrome.storage.onChanged.addListener(onStorage);
    chrome.runtime.onMessage.addListener(onMessage);
    return () => {
      chrome.storage.onChanged.removeListener(onStorage);
      chrome.runtime.onMessage.removeListener(onMessage);
    };
  }, [src, goTo]);

  // Selection toolbar inside PDF pages.
  useEffect(() => {
    let timer = 0;
    let dragging = false;
    const show = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const next = readSelection();
        setSelected(next);
        void publishSelection(src, next?.text ?? '');
      }, 80);
    };
    const onDown = (event: PointerEvent) => {
      if (!(event.target as Element).closest?.('.selmenu')) {
        dragging = true;
        setSelected(null);
      }
    };
    const onUp = (event: PointerEvent) => {
      dragging = false;
      if (!(event.target as Element).closest?.('.selmenu')) show();
    };
    const onChange = () => {
      if (!dragging) show();
    };
    window.document.addEventListener('pointerdown', onDown);
    window.document.addEventListener('pointerup', onUp);
    window.document.addEventListener('selectionchange', onChange);
    return () => {
      window.clearTimeout(timer);
      window.document.removeEventListener('pointerdown', onDown);
      window.document.removeEventListener('pointerup', onUp);
      window.document.removeEventListener('selectionchange', onChange);
    };
  }, [src]);

  function onScroll() {
    setSelected(null);
    const container = scroller.current;
    if (!container) return;
    const middle = container.getBoundingClientRect().top + container.clientHeight / 3;
    for (const element of container.querySelectorAll<HTMLElement>('.reader-page')) {
      const box = element.getBoundingClientRect();
      if (box.bottom >= middle) {
        const page = Number(element.dataset.page);
        if (page !== current) {
          setCurrent(page);
          setPageField(String(page));
        }
        return;
      }
    }
  }

  function zoom(factor: number) {
    const keep = current;
    setScale((value) => Math.max(MIN_SCALE, Math.min(MAX_SCALE, value * factor)));
    requestAnimationFrame(() => goTo(keep, 'auto'));
  }

  async function act(kind: 'highlight' | 'note' | 'explain' | 'ask', color: HighlightColor = 'yellow') {
    if (!selected || !study.item) return;
    const picked = selected;
    window.getSelection()?.removeAllRanges();
    setSelected(null);
    try {
      if (kind === 'highlight') {
        const saved = await createHighlight(
          study.item.id,
          picked.text,
          picked.anchor as unknown as Record<string, string>,
          color,
        );
        study.setHighlights((list) =>
          list.some((x) => x.id === saved.id) ? list.map((x) => (x.id === saved.id ? saved : x)) : [saved, ...list],
        );
        toast(t('Highlighted. It’s saved in your library.'));
      } else if (kind === 'note') {
        setTab('notes');
        setNoteDraft({ id: Date.now(), quote: picked.text, at: null });
      } else if (kind === 'ask') {
        setTab('chat');
        setAsk({
          id: Date.now(),
          text: t('About this passage: “{text}”\n\nWhat does it mean, and why does it matter here?', {
            text: clip(picked.text),
          }),
        });
      } else {
        setPassage({ text: picked.text, answer: '', busy: true, error: null });
        await study.explainPassage(picked.text, (d) =>
          setPassage((p) => (p ? { ...p, answer: p.answer + d } : p)),
        );
        setPassage((p) => (p ? { ...p, busy: false } : p));
      }
    } catch (cause) {
      if (kind === 'explain') setPassage((p) => (p ? { ...p, busy: false, error: cause } : p));
      else study.setError(cause);
    }
  }

  const showHighlight = async (h: Highlight) => {
    if (!pdf) return;
    const squash = (s: string) => s.replace(/\s+/g, '').toLowerCase();
    const needle = squash(h.selected_text).slice(0, 60);
    for (let n = 1; n <= pdf.numPages; n += 1) {
      const tc = await (await pdf.getPage(n)).getTextContent();
      const raw = tc.items.map((i) => ('str' in i ? i.str : '')).join('');
      if (squash(raw).includes(needle) || squash(fixVisualArabic(raw)).includes(needle)) {
        goTo(n);
        return;
      }
    }
    toast(t('Couldn’t find that passage in the pages.'));
  };

  function onDragEnter(event: DragEvent) {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    dragDepth.current += 1;
    setDraggingFile(true);
  }
  function onDragOver(event: DragEvent) {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  }
  function onDragLeave(event: DragEvent) {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDraggingFile(false);
  }
  function onDrop(event: DragEvent) {
    if (!event.dataTransfer.files?.length) return;
    event.preventDefault();
    dragDepth.current = 0;
    setDraggingFile(false);
    const files = Array.from(event.dataTransfer.files);
    if (tabId.current !== undefined) void openSidePanel(tabId.current, window.location.href).catch(() => undefined);
    void (async () => {
      for (const file of files) {
        try {
          const savedMeta = await saveLocalPdf(file);
          onSwitchSource(uploadedPdfUrl(savedMeta.id, savedMeta.fileName));
          return;
        } catch (failure) {
          setDocError(failure instanceof Error ? failure.message : t('Could not open dropped PDF.'));
        }
      }
    })();
  }

  const tool = (label: string, icon: ReactNode, onClick: () => void, on = false) => (
    <button type="button" className={`chip${on ? ' on' : ''}`} disabled={!study.item} onClick={onClick} title={label} aria-label={label}>
      {icon}
      <span className="lbl">{label}</span>
    </button>
  );

  return (
    <main
      className={`main glow-tr workspace${focus ? ' pdf-focus' : ''}`}
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <div className="crumbs">
        <button type="button" className="btn sm" onClick={onOpenLibrary}>
          <IconChevronLeft size={14} className="flip-rtl" />
          {t('PDF')}
        </button>
        <span style={{ color: 'var(--muted-2)' }}>/</span>
        <h1 title={study.title || name}>{study.title || name}</h1>
      </div>

      <div className="toolbar" role="toolbar" aria-label={t('Study tools')}>
        {tool(
          t('Summarize'),
          <IconSummary size={16} />,
          () => {
            if (study.summary.text || study.summary.busy) setTab('summary');
            else void study.summarize(false);
          },
          tab === 'summary',
        )}
        {tool(
          t('Take a note'),
          <IconPen size={16} />,
          () => {
            setTab('notes');
            window.setTimeout(() => document.getElementById('note-input')?.focus(), 30);
          },
          tab === 'notes',
        )}
        {tool(t('Highlights'), <IconHighlight size={16} />, () => setTab('highlights'), tab === 'highlights')}
        {tool(
          t('Ask'),
          <IconChat size={16} />,
          () => {
            setTab('chat');
            window.setTimeout(() => document.getElementById('chat-input')?.focus(), 30);
          },
          tab === 'chat',
        )}
        {tool(t('Quiz'), <IconQuiz size={16} />, () => setTab('quiz'), tab === 'quiz')}
        {tool(t('Flashcards'), <IconCards size={16} />, () => setTab('cards'), tab === 'cards')}

        <div className="row" style={{ marginInlineStart: 'auto', gap: 8 }}>
          {!uploaded && (
            <button type="button" className="btn sm" onClick={() => { window.location.href = urlAtPage(src, current); }}>
              <IconExternal size={14} />
              {t('Browser viewer')}
            </button>
          )}
          <button type="button" className="btn" disabled={!study.item} onClick={() => setExporting(true)}>
            <IconDownload size={16} />
            {t('Export')}
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={!study.item}
            onClick={() => {
              setTab('slides');
              setSlidesTrigger((n) => n + 1);
            }}
          >
            <IconSlides size={16} />
            {t('Make slides')}
          </button>
          {session && (
            <button
              type="button"
              className="icon-btn"
              onClick={() => setSettingsOpen(true)}
              title={t('Preferences')}
              aria-label={t('Preferences')}
            >
              <IconSettings size={16} />
            </button>
          )}
        </div>
      </div>

      <div className="ws">
        <div className="ws-left">
          <ErrorNote error={study.error} />

          {study.unread.length > 0 && (
            <div className="ext-ocr-banner" style={{ margin: 0 }}>
              <span>
                {study.scanning
                  ? t('Reading scanned pages ({done} of {total})…', { done: study.scanning.done, total: study.scanning.total })
                  : t('{n} scanned pages have no text yet.', { n: study.unread.length })}
              </span>
              <button type="button" className="btn sm primary" disabled={Boolean(study.scanning) || !session} onClick={() => void study.scanPages()}>
                {study.scanning ? <span className="spinner" /> : t('Scan pages')}
                <CostTag action="ocr_page" />
              </button>
            </div>
          )}

          <section className="pdf-viewer" aria-label={t('PDF pages')}>
            <div className="pdf-bar">
              <span style={{ fontSize: 13, color: 'var(--muted)' }}>{t('Page')}</span>
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  if (!pdf) return;
                  const target = Math.max(1, Math.min(pdf.numPages, Number(pageField) || current));
                  setPageField(String(target));
                  goTo(target);
                }}
              >
                <input
                  className="input"
                  style={{ width: 64, height: 32, textAlign: 'center' }}
                  aria-label={t('Go to page')}
                  inputMode="numeric"
                  value={pageField}
                  onChange={(event) => setPageField(event.target.value.replace(/\D/g, ''))}
                />
              </form>
              <span style={{ fontSize: 13, color: 'var(--muted)' }}>{t('of {n}', { n: pdf?.numPages || '…' })}</span>
              <div className="end">
                <div className="zoom-group" role="group" aria-label={t('Zoom')}>
                  <button type="button" className="icon-btn sm" aria-label={t('Zoom out')} onClick={() => zoom(1 / 1.15)}>
                    −
                  </button>
                  <button type="button" className="zoom-val" onClick={() => setScale(1)} title={t('Fit to width')}>
                    {Math.round(scale * 100)}%
                  </button>
                  <button type="button" className="icon-btn sm" aria-label={t('Zoom in')} onClick={() => zoom(1.15)}>
                    +
                  </button>
                </div>
                <button
                  type="button"
                  className={`chip sm${focus ? ' on' : ''}`}
                  onClick={() => setFocus(!focus)}
                  aria-pressed={focus}
                  title={focus ? t('Show the study panel (Esc)') : t('Hide the study panel and read wide')}
                >
                  {focus ? <IconX size={14} /> : <IconExpand size={14} />}
                  {focus ? t('Exit focus') : t('Focus')}
                </button>
              </div>
            </div>

            <div className="pdf-scroll" ref={scroller} onScroll={onScroll}>
              {pdf &&
                Array.from({ length: pdf.numPages }, (_, index) => (
                  <ReaderPage key={index + 1} document={pdf} number={index + 1} scale={scale} fallbackSize={pageSize} onText={onText} />
                ))}
              {!pdf && (
                <div className="empty">
                  {needsAccess ? (
                    <>
                      <p>{t('Allow Noetix to read this PDF.')}</p>
                      <button
                        type="button"
                        className="btn primary"
                        onClick={() =>
                          void requestPdfAccess(src).then((granted) => {
                            if (granted) void loadDoc();
                          })
                        }
                      >
                        {t('Allow access')}
                      </button>
                    </>
                  ) : docError ? (
                    <>
                      <div className="alert" role="alert">
                        {docError}
                      </div>
                      <div className="row" style={{ gap: 8 }}>
                        <button type="button" className="btn" onClick={() => void loadDoc()}>
                          {t('Try again')}
                        </button>
                        {uploaded && (
                          <button type="button" className="btn primary" onClick={onOpenLibrary}>
                            {t('Back to Library')}
                          </button>
                        )}
                      </div>
                    </>
                  ) : (
                    <Stage text={t('Opening the pages…')} />
                  )}
                </div>
              )}
            </div>
          </section>

          {passage && (
            <section className="card" style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 10 }} aria-live="polite">
              <div className="row">
                <b className="grow">{t('About the passage you picked')}</b>
                <button type="button" className="btn sm" onClick={() => setPassage(null)}>
                  {t('Close')}
                </button>
              </div>
              <div style={{ fontSize: 13, color: 'var(--muted-2)', borderInlineStart: '3px solid var(--blue-line)', paddingInlineStart: 10 }}>
                {passage.text.slice(0, 400)}
                {passage.text.length > 400 ? '…' : ''}
              </div>
              <ErrorNote error={passage.error} />
              {passage.answer ? <Markdown text={passage.answer} onJumpPage={goTo} /> : passage.busy && <Stage text={t('Explaining…')} />}
            </section>
          )}
        </div>

        {!authReady ? (
          <aside className="ws-right" style={{ justifyContent: 'center', alignItems: 'center' }}>
            <Stage text={t('Loading your account…')} />
          </aside>
        ) : !session ? (
          <aside className="ws-right" style={{ overflow: 'auto' }}>
            <SignInScreen embedded />
          </aside>
        ) : (
          <StudyPanel
            item={study.item}
            tab={tab}
            onTab={setTab}
            sourceWord="pdf"
            onJumpPage={goTo}
            notes={study.notes}
            onNotes={study.setNotes}
            onDraftAbout={async (text) => (study.item ? (await draftPassageNote(study.item.id, text)).body : '')}
            ask={ask}
            onMakeSlides={() => {
              setTab('slides');
              setSlidesTrigger((n) => n + 1);
            }}
            slidesMakeTrigger={slidesTrigger}
            noteDraft={noteDraft}
            highlights={study.highlights}
            onHighlights={study.setHighlights}
            onShowHighlight={(h) => void showHighlight(h)}
            onAskAbout={(text) => {
              setTab('chat');
              setAsk({
                id: Date.now(),
                text: t('About this passage: “{text}”\n\nWhat does it mean, and why does it matter here?', { text: clip(text) }),
              });
            }}
            onNoteAbout={(text) => {
              setTab('notes');
              setNoteDraft({ id: Date.now(), quote: text, at: null });
            }}
            summary={study.summary}
            summaryTools={
              !study.summary.busy && (
                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <div className="chips tight">
                    {(['quick', 'detailed'] as const).map((k) => (
                      <button
                        key={k}
                        type="button"
                        className={`chip sm${study.sumStyle === k ? ' on' : ''}`}
                        onClick={() => void study.summarize(false, k)}
                      >
                        {k === 'quick' ? t('Quick') : t('Detailed')}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    className="icon-btn sm"
                    aria-label={t('Write the summary again')}
                    title={t('Write it again')}
                    onClick={() => void study.summarize(true)}
                  >
                    <IconRefresh size={15} />
                  </button>
                </div>
              )
            }
            summaryEmpty={
              study.reading ? (
                <Stage text={t('Reading page {done} of {total}…', { done: study.reading.done, total: study.reading.total || '…' })} />
              ) : !study.item ? (
                <Skeleton shape="text" count={4} />
              ) : (
                <SummaryStart
                  title={t('Summarize this PDF')}
                  text={t('The main ideas, chapter by chapter, with page numbers.')}
                  styles={[
                    { id: 'quick', label: t('Quick'), hint: t('The main ideas in brief') },
                    { id: 'detailed', label: t('Detailed'), hint: t('Chapter by chapter, with page numbers') },
                  ]}
                  initial={study.sumStyle}
                  chars={itemChars(study.item)}
                  onStart={(style) => void study.summarize(false, style)}
                />
              )
            }
          />
        )}
      </div>

      {draggingFile && (
        <div className="ext-reader-drop-overlay" aria-hidden="true">
          <div className="ext-reader-drop-card">
            <IconUpload size={24} />
            <strong>{t('Drop a PDF here')}</strong>
          </div>
        </div>
      )}

      {selected && session && (
        <SelectionMenu
          x={selected.x}
          y={selected.y}
          bottom={selected.bottom}
          label={t('Page {n}', { n: current })}
          onAsk={() => void act('ask')}
          onExplain={() => void act('explain')}
          onNote={() => void act('note')}
          onHighlight={(c) => void act('highlight', c)}
        />
      )}

      {exporting && study.item && (
        <ExportDialog
          item={study.item}
          title={study.title}
          summary={study.summary.text}
          notes={study.notes}
          highlights={study.highlights}
          onClose={() => setExporting(false)}
        />
      )}

      {session && (
        <>
          <AccountSettings open={settingsOpen} onClose={() => setSettingsOpen(false)} session={session} />
          <WelcomeGift />
        </>
      )}
      <Toaster />
    </main>
  );
}
