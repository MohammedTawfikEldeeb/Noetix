import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react';
import { ExternalLink, FileText, FolderUp, MessageCircle, Minus, PanelRight, Plus, Sparkles, StickyNote, Highlighter } from 'lucide-react';
import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { canonicalUrl, isUploadedPdfUrl, pdfFileName, uploadedPdfId, uploadedPdfUrl } from '../../../shared/utils/url';
import { HIGHLIGHT_COLORS, type HighlightColor, type TextAnchor } from '../../highlights/types/highlight.types';
import { saveLocalPdf, touchLocalPdf } from '../services/local-pdf.store';
import { hasPdfAccess, requestPdfAccess } from '../services/pdf-access';
import { readPdfBytes } from '../services/pdf-extract';
import { urlAtPage } from '../utils/pdf-text';
import { highlightsKey, publishSelection, READER_GOTO_MESSAGE, type PublishedHighlights } from './reader-bridge';
import { ReaderPage, type PageSize } from './ReaderPage';
import { buildStream, findSpan } from './text-match';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

type PdfDocument = Awaited<ReturnType<typeof pdfjs.getDocument>['promise']>;
type Painted = PublishedHighlights['items'][number];
type Selected = { text: string; anchor: TextAnchor; range: Range; left: number; top: number };

const MIN_SCALE = 0.5;
const MAX_SCALE = 3;
const TOOLBAR_WIDTH = 340;

/** pdf.js needs these data files for non-embedded fonts, CJK text and some image types. */
const assetUrl = (folder: string) => chrome.runtime.getURL(`/pdfjs/${folder}/` as never);

/** Repaints every saved highlight on the pages that are drawn, using the CSS Highlight API. */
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

/** The current selection, when it is text of the document, with the surroundings that identify it. */
function readSelection(): Selected | null {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
  const range = selection.getRangeAt(0).cloneRange();
  const layer = elementOf(range.startContainer)?.closest('.textLayer');
  if (!layer) return null;
  const text = selection.toString().replace(/\s*\n\s*/g, ' ').trim().slice(0, 20_000);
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
    anchor: { exact: text, prefix: full.slice(Math.max(0, start - 48), start), suffix: layer.contains(range.endContainer) ? full.slice(end, end + 48) : '' },
    range,
    left: Math.max(8, Math.min(window.innerWidth - TOOLBAR_WIDTH - 8, rect.left + rect.width / 2 - TOOLBAR_WIDTH / 2)),
    top: Math.max(54, rect.top > 104 ? rect.top - 46 : Math.min(window.innerHeight - 48, rect.bottom + 10)),
  };
}

const hashPage = () => Number(window.location.hash.match(/page=(\d+)/)?.[1]) || 0;

/**
 * Noetix's own PDF reader, opened from the side panel. Chrome's viewer lets no extension
 * touch the document; here the pages are ours, so selecting text offers the same toolbar as
 * on a webpage and highlights are painted on the page.
 */
export function PdfReader({ src, onOpenLibrary, onSwitchSource }: {
  src: string;
  onOpenLibrary: () => void;
  onSwitchSource: (nextSrc: string) => void;
}) {
  const [pdf, setPdf] = useState<PdfDocument | null>(null);
  const [pageSize, setPageSize] = useState<PageSize>({ width: 612, height: 792 });
  const [error, setError] = useState('');
  const [needsAccess, setNeedsAccess] = useState(false);
  const [scale, setScale] = useState(1);
  const [current, setCurrent] = useState(1);
  const [pageField, setPageField] = useState('1');
  const [saved, setSaved] = useState<Painted[]>([]);
  const [pending, setPending] = useState<Painted[]>([]);
  const [selected, setSelected] = useState<Selected | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [draggingFile, setDraggingFile] = useState(false);
  const layers = useRef(new Map<number, HTMLElement>());
  const highlightsRef = useRef<Painted[]>([]);
  const scroller = useRef<HTMLDivElement>(null);
  const tabId = useRef<number | undefined>(undefined);
  const pdfRef = useRef<PdfDocument | null>(null);
  const dragDepth = useRef(0);
  const uploaded = isUploadedPdfUrl(src);
  const localId = uploadedPdfId(src);
  const name = pdfFileName(src);
  highlightsRef.current = [...saved, ...pending];

  const repaint = useCallback(() => paintHighlights(layers.current, highlightsRef.current), []);
  const onText = useCallback((page: number, layer: HTMLElement | null) => {
    if (layer) layers.current.set(page, layer);
    else layers.current.delete(page);
    repaint();
  }, [repaint]);
  useEffect(repaint, [saved, pending]);

  const goTo = useCallback((page: number, behavior: ScrollBehavior = 'auto') => {
    scroller.current?.querySelector(`[data-page="${page}"]`)?.scrollIntoView({ block: 'start', behavior });
  }, []);

  const load = useCallback(async () => {
    setError('');
    try {
      if (!(await hasPdfAccess(src))) { setNeedsAccess(true); return; }
      setNeedsAccess(false);
      const bytes = await readPdfBytes(src);
      const opened = await pdfjs.getDocument({
        data: new Uint8Array(bytes),
        cMapUrl: assetUrl('cmaps'), cMapPacked: true,
        standardFontDataUrl: assetUrl('standard_fonts'),
        // The extension's security policy does not allow WebAssembly; pdf.js has JS fallbacks.
        wasmUrl: assetUrl('wasm'), useWasm: false,
      }).promise;
      const first = (await opened.getPage(1)).getViewport({ scale: 1 });
      setPageSize({ width: first.width, height: first.height });
      setScale(Math.max(MIN_SCALE, Math.min(1.6, (window.innerWidth - 40) / first.width)));
      void pdfRef.current?.destroy();
      pdfRef.current = opened;
      setPdf(opened);
      if (localId) void touchLocalPdf(localId, { pageCount: opened.numPages }).catch(() => undefined);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'This PDF could not be opened.');
    }
  }, [src, localId]);

  useEffect(() => () => {
    void pdfRef.current?.destroy();
    pdfRef.current = null;
  }, []);

  useEffect(() => {
    window.document.title = name;
    void chrome.tabs.getCurrent().then((tab) => { tabId.current = tab?.id; });
    void load();
  }, [load, name]);

  useEffect(() => {
    if (!pdf) return;
    const target = hashPage();
    if (target > 1) requestAnimationFrame(() => goTo(target));
  }, [pdf, goTo]);

  // Saved highlights come from the panel; cited pages are asked for the same way.
  useEffect(() => {
    const key = highlightsKey(src);
    const apply = (value: unknown) => {
      const published = value as PublishedHighlights | undefined;
      if (!published?.items) return;
      setSaved(published.items);
      setPending([]);
    };
    void chrome.storage.session.get(key).then((stored) => apply(stored[key]));
    const onStorage = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'session' && changes[key]) apply(changes[key].newValue);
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

  // The toolbar appears once the drag is over, not while the selection is still growing.
  useEffect(() => {
    let timer = 0;
    let dragging = false;
    const show = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const next = readSelection();
        setSelected(next);
        setPaletteOpen(false);
        // A cleared selection is reported too, so a new note does not pick up a stale one.
        void publishSelection(src, next?.text ?? '');
      }, 80);
    };
    const onDown = (event: PointerEvent) => { if (!(event.target as Element).closest?.('.reader-selection-bar')) { dragging = true; setSelected(null); } };
    const onUp = (event: PointerEvent) => { dragging = false; if (!(event.target as Element).closest?.('.reader-selection-bar')) show(); };
    const onChange = () => { if (!dragging) show(); };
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
        if (page !== current) { setCurrent(page); setPageField(String(page)); }
        return;
      }
    }
  }

  function zoom(factor: number) {
    const keep = current;
    setScale((value) => Math.max(MIN_SCALE, Math.min(MAX_SCALE, value * factor)));
    requestAnimationFrame(() => goTo(keep));
  }

  const openPanel = () => {
    if (tabId.current === undefined) return Promise.resolve();
    // sidePanel.open() must run synchronously inside the user gesture.
    const opening = chrome.sidePanel.open({ tabId: tabId.current });
    void chrome.storage.session.set({ noetixActiveWebPage: { tabId: tabId.current, url: window.location.href } });
    return opening;
  };

  /** Sends a selection action to the side panel, opening it first when it is closed. */
  function act(action: 'highlight' | 'summary' | 'note' | 'chat', color?: HighlightColor) {
    if (!selected) return;
    const message = {
      url: src, action, selectedText: selected.text, anchorData: selected.anchor, color,
      actionId: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    };
    const opening = openPanel();
    if (action === 'highlight' && color) setPending((rows) => [...rows, { id: message.actionId, selected_text: selected.text, color, anchor_data: selected.anchor }]);
    window.getSelection()?.removeAllRanges();
    setSelected(null);
    // Parked in storage for a panel that is still opening, and sent to one already open.
    void Promise.all([opening, chrome.storage.session.set({ pendingWebSelection: message })])
      .then(() => chrome.runtime.sendMessage({ type: 'NOETIX_WEBPAGE_ACTION', ...message }))
      .catch(() => undefined);
  }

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
    void openPanel();
    void (async () => {
      let first: { id: string; fileName: string } | null = null;
      for (const file of files) {
        try {
          const savedMeta = await saveLocalPdf(file);
          if (!first) first = savedMeta;
        } catch (failure) {
          if (!first) setError(failure instanceof Error ? failure.message : 'Could not open dropped PDF.');
        }
      }
      if (first) onSwitchSource(uploadedPdfUrl(first.id, first.fileName));
    })();
  }

  return (
    <div
      className="reader"
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <header className="reader-topbar">
        <div className="reader-title"><FileText size={15} /><strong title={name}>{name}</strong></div>
        {pdf && <div className="reader-controls">
          <form onSubmit={(event) => { event.preventDefault(); const page = Math.max(1, Math.min(pdf.numPages, Number(pageField) || current)); setPageField(String(page)); goTo(page); }}>
            <input aria-label="Page number" inputMode="numeric" value={pageField} onChange={(event) => setPageField(event.target.value.replace(/\D/g, ''))} />
            <span>/ {pdf.numPages}</span>
          </form>
          <button type="button" aria-label="Zoom out" title="Zoom out" onClick={() => zoom(1 / 1.15)}><Minus size={14} /></button>
          <span className="reader-zoom">{Math.round(scale * 100)}%</span>
          <button type="button" aria-label="Zoom in" title="Zoom in" onClick={() => zoom(1.15)}><Plus size={14} /></button>
        </div>}
        <div className="reader-controls">
          <button type="button" className="reader-text-button" title="Upload PDF or open local library" onClick={onOpenLibrary}><FolderUp size={13} />Library</button>
          {!uploaded && <button type="button" className="reader-text-button" title="Open in Chrome’s viewer (print, download, search)" onClick={() => { window.location.href = urlAtPage(src, current); }}><ExternalLink size={13} />Chrome viewer</button>}
          <button type="button" className="reader-text-button primary" onClick={() => void openPanel()}><PanelRight size={13} />Noetix panel</button>
        </div>
      </header>
      <div ref={scroller} className="reader-pages" onScroll={onScroll}>
        {pdf && Array.from({ length: pdf.numPages }, (_, index) => (
          <ReaderPage key={index + 1} document={pdf} number={index + 1} scale={scale} fallbackSize={pageSize} onText={onText} />
        ))}
        {!pdf && <div className="reader-state">
          {needsAccess ? <>
            <p>Allow Noetix to read this PDF.</p>
            <button type="button" className="reader-text-button primary" onClick={() => void requestPdfAccess(src).then((granted) => { if (granted) void load(); })}>Allow access</button>
          </> : error ? <>
            <p role="alert">{error}</p>
            <div className="reader-state-actions">
              <button type="button" className="reader-text-button" onClick={() => void load()}>Try again</button>
              {uploaded && <button type="button" className="reader-text-button primary" onClick={onOpenLibrary}>Back to Library</button>}
            </div>
          </> : <p role="status">Opening the PDF…</p>}
        </div>}
      </div>
      {draggingFile && (
        <div className="reader-drop-overlay" aria-hidden="true">
          <div className="reader-drop-card">
            <FolderUp size={24} />
            <strong>Drop PDF to open in Noetix Reader</strong>
          </div>
        </div>
      )}
      {selected && <div className="reader-selection-bar" style={{ left: selected.left, top: selected.top }} onMouseDown={(event) => event.preventDefault()}>
        <button type="button" className={paletteOpen ? 'active' : ''} onClick={() => setPaletteOpen((open) => !open)}><Highlighter size={13} />Highlight</button>
        {paletteOpen && <span className="reader-palette">{HIGHLIGHT_COLORS.map((color) => <button key={color} type="button" className={`reader-swatch ${color}`} title={`${color} highlight`} aria-label={`${color} highlight`} onClick={() => act('highlight', color)} />)}</span>}
        <button type="button" onClick={() => act('summary')}><Sparkles size={13} />Summarize</button>
        <button type="button" onClick={() => act('note')}><StickyNote size={13} />Note</button>
        <button type="button" onClick={() => act('chat')}><MessageCircle size={13} />Ask</button>
      </div>}
    </div>
  );
}
