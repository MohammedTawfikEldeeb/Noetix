import { useEffect, useRef, useState } from 'react';
import * as pdfjs from 'pdfjs-dist';

export type PageSize = { width: number; height: number };
type PdfDocument = Awaited<ReturnType<typeof pdfjs.getDocument>['promise']>;

/**
 * One page of the reader. It is drawn only while near the viewport (a book has hundreds),
 * as a canvas with pdf.js's transparent text layer on top, which is what makes the text
 * selectable and highlightable.
 */
export function ReaderPage({ document, number, scale, fallbackSize, onText }: {
  document: PdfDocument;
  number: number;
  scale: number;
  fallbackSize: PageSize;
  /** The text layer once drawn, or null when the page is released. */
  onText: (page: number, layer: HTMLElement | null) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const canvasHost = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [size, setSize] = useState<PageSize | null>(null);

  useEffect(() => {
    const element = host.current;
    if (!element) return;
    // The pages scroll inside their own box, so it must be the root for the margin to apply.
    const observer = new IntersectionObserver((entries) => setNear(Boolean(entries[0]?.isIntersecting)), { root: element.parentElement, rootMargin: '1500px 0px' });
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
      const page = await document.getPage(number);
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
      const task = page.render({ canvas, viewport, transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0] });
      renderTask = task;
      await task.promise;
      if (cancelled) return;
      target.replaceChildren(canvas, layer);
      const text = new pdfjs.TextLayer({ textContentSource: page.streamTextContent(), container: layer, viewport });
      textLayer = text;
      await text.render();
      if (!cancelled) onText(number, layer);
    })().catch((error: unknown) => {
      if ((error as { name?: string })?.name !== 'RenderingCancelledException' && !cancelled) console.warn(`[Noetix] Could not draw page ${number}:`, error);
    });
    return () => {
      cancelled = true;
      renderTask?.cancel();
      textLayer?.cancel();
      onText(number, null);
      target.replaceChildren();
    };
  }, [near, document, number, scale]);

  const shown = size ?? fallbackSize;
  return (
    <div
      ref={host}
      className="reader-page"
      data-page={number}
      style={{ width: Math.floor(shown.width * scale), height: Math.floor(shown.height * scale), ['--scale-factor' as string]: scale, ['--total-scale-factor' as string]: scale }}
    >
      <div ref={canvasHost} className="reader-page-content" />
      <span className="reader-page-number" aria-hidden="true">{number}</span>
    </div>
  );
}
