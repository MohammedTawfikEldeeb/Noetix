import { useEffect, useRef, useState } from 'react';
import { CANVAS, renderSlideInto, type Deck, type ThemeId } from '@noetix/slides';
import './slide-fonts';

export const heightFor = (width: number) => Math.round((width * CANVAS.height) / CANVAS.width);

/** One slide drawn at `width` CSS pixels by the shared renderer (thumbnails, theme cards, present view). */
export function SlideFrame({ deck, index, width, theme, animate = false }: { deck: Deck; index: number; width: number; theme?: ThemeId; animate?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || width <= 0) return;
    void renderSlideInto(el, deck, index, width, { theme, animate });
  }, [deck, index, width, theme, animate]);
  return <div ref={ref} style={{ width, height: heightFor(width) }} />;
}

/** The content width of an element, kept current on resize. */
export function useWidth(): [(el: HTMLElement | null) => void, number] {
  const [el, setEl] = useState<HTMLElement | null>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!el) return;
    const measure = () => setWidth(Math.floor(el.clientWidth));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return [setEl, width];
}
