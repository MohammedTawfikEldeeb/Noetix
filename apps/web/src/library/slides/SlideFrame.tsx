import { useEffect, useRef, useState } from 'react';
import { CANVAS, renderSlideInto, type Deck, type RenderOptions, type ThemeId } from '@noetix/slides';
import './slide-fonts';

export const heightFor = (width: number) => Math.round((width * CANVAS.height) / CANVAS.width);

/** One slide drawn at `width` CSS pixels (a thumbnail, a list cover, the present view). */
export function SlideFrame({ deck, index, width, theme, animate = false, linkFor, className }: {
  deck: Deck;
  index: number;
  width: number;
  theme?: ThemeId;
  animate?: boolean;
  linkFor?: RenderOptions['linkFor'];
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element || width <= 0) return;
    void renderSlideInto(element, deck, index, width, { theme, animate, linkFor });
  }, [deck, index, width, theme, animate, linkFor]);
  return <div ref={ref} className={className} style={{ width, height: heightFor(width) }} />;
}

/** The size of an element's content box, kept current as the window is resized. Pass the
 * returned callback as the element's `ref`; it measures whenever the element appears. */
export function useSize(): [(element: HTMLElement | null) => void, { width: number; height: number }] {
  const [element, setElement] = useState<HTMLElement | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    if (!element) return;
    const measure = () => setSize({ width: Math.floor(element.clientWidth), height: Math.floor(element.clientHeight) });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return [setElement, size];
}
