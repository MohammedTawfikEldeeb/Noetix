import { useEffect, useRef, useState, type RefObject } from 'react';
import { CANVAS, renderSlideInto, type Deck, type ThemeId } from '@noetix/slides';
import '../services/slide-fonts';

export const heightFor = (width: number) => Math.round((width * CANVAS.height) / CANVAS.width);

/** One slide drawn at `width` CSS pixels. Timestamp chips seek the video instead of opening a tab. */
export function SlideFrame({
  deck,
  index,
  width,
  theme,
  animate = false,
  onSeek,
  className,
}: {
  deck: Deck;
  index: number;
  width: number;
  theme?: ThemeId;
  animate?: boolean;
  onSeek?: (seconds: number) => void;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const seekable = Boolean(onSeek);
  useEffect(() => {
    const element = ref.current;
    if (!element || width <= 0) return;
    void renderSlideInto(element, deck, index, width, {
      theme,
      animate,
      linkFor: seekable ? (src) => ('t' in src ? `#t=${src.t}` : null) : undefined,
    });
  }, [deck, index, width, theme, animate, seekable]);
  return (
    <div
      ref={ref}
      className={className}
      style={{ width, height: heightFor(width) }}
      onClick={(event) => {
        const link = (event.target as HTMLElement).closest('a[href^="#t="]');
        if (!link) return;
        event.preventDefault();
        onSeek?.(Number(link.getAttribute('href')!.slice(3)));
      }}
    />
  );
}

/**
 * Follows whatever element `ref` points at. A ref's object never changes, so an effect keyed on it
 * runs once: if the element appears later (the slide viewer opens after the list), it was never
 * measured and the slide stayed at the fallback width. This re-checks after every render.
 */
function useRefElement(ref: RefObject<HTMLElement | null>): HTMLElement | null {
  const [element, setElement] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (ref.current !== element) setElement(ref.current);
  });
  return element;
}

/** The content width of an element, kept current as the panel is resized. */
export function useWidth(ref: RefObject<HTMLElement | null>, fallback = 380): number {
  const [width, setWidth] = useState(fallback);
  const element = useRefElement(ref);
  useEffect(() => {
    if (!element) return;
    const measure = () => setWidth(Math.max(160, Math.floor(element.clientWidth)));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return width;
}

/** Measures any element via a ref, returning `[ref, width]`. */
export function useElementWidth(): [RefObject<HTMLElement | null>, number] {
  const ref = useRef<HTMLElement | null>(null);
  const [width, setWidth] = useState(0);
  const element = useRefElement(ref);
  useEffect(() => {
    if (!element) return;
    const measure = () => setWidth(Math.floor(element.clientWidth));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return [ref, width];
}
