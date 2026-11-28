import { useCallback, useEffect, useRef, useState } from 'react';
import { FileText, Highlighter, Maximize2, MessageCircle, Minus, PanelLeftClose, Plus, Sparkles, StickyNote } from 'lucide-react';
import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import 'pdfjs-dist/web/pdf_viewer.css';
import type { HighlightColor, LibraryHighlight } from '../library.types';
import { buildStream, findSpan } from './text-match';
import './web-pdf.css';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

type PdfDocument = Awaited<ReturnType<typeof pdfjs.getDocument>['promise']>;
type PageSize = { width: number; height: number };
type SelectedText = {
  text: string;
  anchor: { exact: string; prefix: string; suffix: string };
  left: number;
  top: number;
};

const HIGHLIGHT_COLORS: HighlightColor[] = ['yellow', 'blue', 'green', 'pink', 'purple', 'orange', 'red'];
const MIN_SCALE = 0.55;
const MAX_SCALE = 2.6;
const TOOLBAR_WIDTH = 330;

function paintHighlights(layers: ReadonlyMap<number, HTMLElement>, highlights: readonly LibraryHighlight[]): void {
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
    if (list) registry.set(`noetix-web-${color}`, new HighlightClass(...list));
    else registry.delete(`noetix-web-${color}`);
  }
}

const elementOf = (node: Node | null) => (node instanceof Element ? node : node?.parentElement ?? null);

function readSelection(root: HTMLElement | null): SelectedText | null {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
  const range = selection.getRangeAt(0).cloneRange();
  const layer = elementOf(range.startContainer)?.closest('.textLayer');
  if (!layer || (root && !root.contains(layer))) return null;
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
    anchor: {
      exact: text,
      prefix: full.slice(Math.max(0, start - 48), start),
      suffix: layer.contains(range.endContainer) ? full.slice(end, end + 48) : '',
    },
    left: Math.max(10, Math.min(window.innerWidth - TOOLBAR_WIDTH - 10, rect.left + rect.width / 2 - TOOLBAR_WIDTH / 2)),
    top: Math.max(76, rect.top > 120 ? rect.top - 46 : Math.min(window.innerHeight - 52, rect.bottom + 10)),
  };
}

function ReaderPage({
  document: pdfDoc,
  number,
  scale,
  fallbackSize,
  onText,
}: {
  document: PdfDocument;
  number: number;
  scale: number;
  fallbackSize: PageSize;
  onText: (page: number, layer: HTMLElement | null) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const canvasHost = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [size, setSize] = useState<PageSize | null>(null);

  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const observer = new IntersectionObserver(
      (entries) => setNear(Boolean(entries[0]?.isIntersecting)),
      { root: element.parentElement, rootMargin: '1200px 0px' },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const target = canvasHost.current;
    if (!near || !target) return;
    let cancelled = false;
    let renderTask: { cancel: () => void } | null = null;
    let textLayer: { cancel: () => void } | null = null;

    void (async () => {
      const page = await pdfDoc.getPage(number);
      if (cancelled) return;
      const base = page.getViewport({ scale: 1 });
      setSize({ width: base.width, height: base.height });
      const viewport = page.getViewport({ scale });
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      const canvas = window.document.createElement('canvas');
      canvas.width = Math.floor(viewport.width * ratio);
      canvas.height = Math.floor(viewport.height * ratio);
      const layer = window.document.createElement('div');
      layer.className = 'textLayer';
      const task = page.render({
        canvas,
        viewport,
        transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0],
      });
      renderTask = task;
      await task.promise;
      if (cancelled) return;
      target.replaceChildren(canvas, layer);
      const text = new pdfjs.TextLayer({
        textContentSource: page.streamTextContent(),
        container: layer,
        viewport,
      });
      textLayer = text;
      await text.render();
      if (!cancelled) onText(number, layer);
    })().catch((err: unknown) => {
      if ((err as { name?: string })?.name !== 'RenderingCancelledException' && !cancelled) {
        console.warn(`[Noetix] Could not render page ${number}:`, err);
      }
    });

    return () => {
      cancelled = true;
      renderTask?.cancel();
      textLayer?.cancel();
      onText(number, null);
      target.replaceChildren();
    };
  }, [near, pdfDoc, number, scale, onText]);

  const shown = size ?? fallbackSize;
  return (
    <div
      ref={host}
      className="web-reader-page"
      data-page={number}
      style={{
        width: Math.floor(shown.width * scale),
        height: Math.floor(shown.height * scale),
        ['--scale-factor' as string]: scale,
        ['--total-scale-factor' as string]: scale,
      }}
    >
      <div ref={canvasHost} className="web-reader-page-content" />
      <span className="web-reader-page-number" aria-hidden="true">{number}</span>
    </div>
  );
}

export type ReaderAction = {
  kind: 'highlight' | 'summary' | 'note' | 'chat';
  text: string;
  anchor: { exact: string; prefix: string; suffix: string };
  color?: HighlightColor;
};

export function WebPdfReader({
  bytes,
  title,
  highlights,
  targetPage,
  onAction,
  onCollapse,
}: {
  bytes: ArrayBuffer;
  title: string;
  highlights: readonly LibraryHighlight[];
  targetPage: { page: number; seq: number } | null;
  onAction: (action: ReaderAction) => void;
  onCollapse?: () => void;
}) {
  const [pdf, setPdf] = useState<PdfDocument | null>(null);
  const [pageSize, setPageSize] = useState<PageSize>({ width: 612, height: 792 });
  const [error, setError] = useState('');
  const [scale, setScale] = useState(1);
  const [current, setCurrent] = useState(1);
  const [pageField, setPageField] = useState('1');
  const [selected, setSelected] = useState<SelectedText | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);

  const layers = useRef(new Map<number, HTMLElement>());
  const highlightsRef = useRef<readonly LibraryHighlight[]>(highlights);
  const scroller = useRef<HTMLDivElement>(null);
  highlightsRef.current = highlights;

  const repaint = useCallback(() => paintHighlights(layers.current, highlightsRef.current), []);
  const onText = useCallback(
    (page: number, layer: HTMLElement | null) => {
      if (layer) layers.current.set(page, layer);
      else layers.current.delete(page);
      repaint();
    },
    [repaint],
  );

  useEffect(repaint, [highlights, repaint]);

  useEffect(() => {
    let cancelled = false;
    let openedDoc: PdfDocument | null = null;
    setError('');
    setPdf(null);

    void pdfjs
      .getDocument({
        data: new Uint8Array(bytes.slice(0)),
        cMapUrl: '/pdfjs/cmaps/',
        cMapPacked: true,
        standardFontDataUrl: '/pdfjs/standard_fonts/',
        useWasm: false,
      })
      .promise.then(async (opened) => {
        if (cancelled) {
          void opened.destroy();
          return;
        }
        openedDoc = opened;
        const first = (await opened.getPage(1)).getViewport({ scale: 1 });
        if (cancelled) return;
        setPageSize({ width: first.width, height: first.height });
        const containerWidth = scroller.current?.clientWidth || 580;
        setScale(Math.max(MIN_SCALE, Math.min(1.45, (containerWidth - 36) / first.width)));
        setPdf(opened);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Could not render this PDF.');
      });

    return () => {
      cancelled = true;
      void openedDoc?.destroy();
    };
  }, [bytes]);

  const goTo = useCallback((page: number, behavior: ScrollBehavior = 'auto') => {
    scroller.current?.querySelector(`[data-page="${page}"]`)?.scrollIntoView({ block: 'start', behavior });
  }, []);

  useEffect(() => {
    if (!pdf || !targetPage) return;
    const bounded = Math.max(1, Math.min(pdf.numPages, targetPage.page));
    setCurrent(bounded);
    setPageField(String(bounded));
    goTo(bounded, 'smooth');
  }, [pdf, targetPage, goTo]);

  useEffect(() => {
    let timer = 0;
    let dragging = false;
    const show = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const next = readSelection(scroller.current);
        setSelected(next);
        setPaletteOpen(false);
      }, 80);
    };
    const onDown = (event: PointerEvent) => {
      if (!(event.target as Element).closest?.('.web-reader-selection-bar')) {
        dragging = true;
        setSelected(null);
      }
    };
    const onUp = (event: PointerEvent) => {
      dragging = false;
      if (!(event.target as Element).closest?.('.web-reader-selection-bar')) show();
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
  }, []);

  function onScroll() {
    setSelected(null);
    const container = scroller.current;
    if (!container) return;
    const middle = container.getBoundingClientRect().top + container.clientHeight / 3;
    for (const element of container.querySelectorAll<HTMLElement>('.web-reader-page')) {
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
    requestAnimationFrame(() => goTo(keep));
  }

  function fitWidth() {
    const containerWidth = scroller.current?.clientWidth;
    if (!containerWidth || !pageSize.width) return;
    const keep = current;
    setScale(Math.max(MIN_SCALE, Math.min(MAX_SCALE, (containerWidth - 36) / pageSize.width)));
    requestAnimationFrame(() => goTo(keep));
  }

  function trigger(kind: ReaderAction['kind'], color?: HighlightColor) {
    if (!selected) return;
    onAction({ kind, text: selected.text, anchor: selected.anchor, color });
    window.getSelection()?.removeAllRanges();
    setSelected(null);
    setPaletteOpen(false);
  }

  return (
    <div className="web-reader">
      <header className="web-reader-topbar">
        <div className="web-reader-title">
          <FileText size={14} />
          <strong title={title}>{title}</strong>
        </div>

        {pdf && (
          <div className="web-reader-controls">
            <form
              onSubmit={(event) => {
                event.preventDefault();
                const page = Math.max(1, Math.min(pdf.numPages, Number(pageField) || current));
                setPageField(String(page));
                goTo(page, 'smooth');
              }}
            >
              <input
                aria-label="Page number"
                inputMode="numeric"
                value={pageField}
                onChange={(event) => setPageField(event.target.value.replace(/\D/g, ''))}
              />
              <span>/ {pdf.numPages}</span>
            </form>
            <button type="button" aria-label="Zoom out" title="Zoom out" onClick={() => zoom(1 / 1.15)}>
              <Minus size={13} />
            </button>
            <span className="web-reader-zoom">{Math.round(scale * 100)}%</span>
            <button type="button" aria-label="Zoom in" title="Zoom in" onClick={() => zoom(1.15)}>
              <Plus size={13} />
            </button>
            <button type="button" aria-label="Fit page width" title="Fit page width" onClick={fitWidth}>
              <Maximize2 size={13} />
            </button>
            {onCollapse && (
              <button type="button" aria-label="Hide PDF reader" title="Hide PDF reader" onClick={onCollapse}>
                <PanelLeftClose size={14} />
              </button>
            )}
          </div>
        )}
      </header>

      <div ref={scroller} className="web-reader-pages" onScroll={onScroll}>
        {pdf &&
          Array.from({ length: pdf.numPages }, (_, index) => (
            <ReaderPage
              key={index + 1}
              document={pdf}
              number={index + 1}
              scale={scale}
              fallbackSize={pageSize}
              onText={onText}
            />
          ))}
        {!pdf && (
          <div className="web-reader-state">
            {error ? <p role="alert">{error}</p> : <p role="status">Rendering PDF pages…</p>}
          </div>
        )}
      </div>

      {selected && (
        <div
          className="web-reader-selection-bar"
          style={{ left: selected.left, top: selected.top }}
          onMouseDown={(event) => event.preventDefault()}
        >
          <button type="button" className={paletteOpen ? 'active' : ''} onClick={() => setPaletteOpen((open) => !open)}>
            <Highlighter size={13} />
            Highlight
          </button>
          {paletteOpen && (
            <span className="web-reader-palette">
              {HIGHLIGHT_COLORS.map((color) => (
                <button
                  key={color}
                  type="button"
                  className={`web-reader-swatch ${color}`}
                  title={`${color} highlight`}
                  aria-label={`${color} highlight`}
                  onClick={() => trigger('highlight', color)}
                />
              ))}
            </span>
          )}
          <button type="button" onClick={() => trigger('summary')}>
            <Sparkles size={13} />
            Summarize
          </button>
          <button type="button" onClick={() => trigger('note')}>
            <StickyNote size={13} />
            Note
          </button>
          <button type="button" onClick={() => trigger('chat')}>
            <MessageCircle size={13} />
            Ask
          </button>
        </div>
      )}
    </div>
  );
}
