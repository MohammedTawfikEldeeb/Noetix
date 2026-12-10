import { useEffect, useRef, useState, type RefObject } from 'react';

const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/**
 * Adds `data-in` to every `[data-reveal]` element inside `root` the first time it scrolls into view.
 * Children can stagger with `style={{ '--i': n }}` in CSS.
 */
/** `key` re-runs it when new content mounts (a tab switch), so what appears gets revealed too. */
export function useReveal(root: RefObject<HTMLElement | null>, key?: unknown) {
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const targets = [...el.querySelectorAll<HTMLElement>('[data-reveal]')];
    if (reducedMotion() || !('IntersectionObserver' in window)) { targets.forEach((t) => t.setAttribute('data-in', '')); return; }
    const io = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.setAttribute('data-in', '');
        io.unobserve(entry.target);
      }
    }, { rootMargin: '0px 0px -12% 0px', threshold: 0.12 });
    targets.forEach((t) => io.observe(t));
    return () => io.disconnect();
  }, [root, key]);
}

/** Cursor-following glow: sets --mx / --my on the hovered `.spot` card. One listener for the page. */
export function useSpotlight(root: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const el = root.current;
    if (!el || reducedMotion()) return;
    const onMove = (event: PointerEvent) => {
      const card = (event.target as Element | null)?.closest<HTMLElement>('.spot');
      if (!card) return;
      const rect = card.getBoundingClientRect();
      card.style.setProperty('--mx', `${event.clientX - rect.left}px`);
      card.style.setProperty('--my', `${event.clientY - rect.top}px`);
    };
    el.addEventListener('pointermove', onMove);
    return () => el.removeEventListener('pointermove', onMove);
  }, [root]);
}

/** Cycles 0..count-1 every `ms` while the element is on screen and not hovered. */
export function useAutoStep(count: number, ms = 3200): [number, (n: number) => void, RefObject<HTMLOListElement | null>] {
  const [step, setStep] = useState(0);
  const ref = useRef<HTMLOListElement | null>(null);
  const paused = useRef(false);
  const visible = useRef(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([entry]) => { visible.current = entry.isIntersecting; }, { threshold: 0.3 });
    io.observe(el);
    const enter = () => { paused.current = true; };
    const leave = () => { paused.current = false; };
    el.addEventListener('pointerenter', enter);
    el.addEventListener('pointerleave', leave);
    const timer = window.setInterval(() => {
      if (visible.current && !paused.current && !reducedMotion()) setStep((s) => (s + 1) % count);
    }, ms);
    return () => { io.disconnect(); window.clearInterval(timer); el.removeEventListener('pointerenter', enter); el.removeEventListener('pointerleave', leave); };
  }, [count, ms]);
  return [step, setStep, ref];
}

/** Counts up to `to` once the number scrolls into view. Prerendered pages hold the final number. */
export function CountUp({ to, suffix = '' }: { to: number; suffix?: string }) {
  const [value, setValue] = useState(to);
  const ref = useRef<HTMLSpanElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (reducedMotion()) { setValue(to); return; }
    setValue(0);
    let frame = 0;
    const io = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      io.disconnect();
      const start = performance.now();
      const tick = (now: number) => {
        const p = Math.min(1, (now - start) / 1100);
        setValue(Math.round(to * (1 - (1 - p) ** 3)));
        if (p < 1) frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
    }, { threshold: 0.6 });
    io.observe(el);
    return () => { io.disconnect(); cancelAnimationFrame(frame); };
  }, [to]);
  return <span ref={ref}>{value}{suffix}</span>;
}
