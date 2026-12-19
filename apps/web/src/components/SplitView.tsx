import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { t } from '../i18n';

const read = (key: string) => {
  const n = Number(localStorage.getItem(key));
  return n > 0 && n < 100 ? n : null;
};

/**
 * Two parts, one above the other, with a divider that moves the space between them: drag it,
 * use the arrow keys, or double-click for the default. The top part's share is remembered as a
 * percentage, so it suits any window; app.css keeps both parts at a usable size.
 */
export function SplitView({ storageKey, label, top, bottom, onResized }: { storageKey: string; label: string; top: ReactNode; bottom: ReactNode; onResized?: () => void }) {
  const [share, setShare] = useState(() => read(storageKey));
  // What the top part really takes, after the limits.
  const [shown, setShown] = useState(50);
  const box = useRef<HTMLDivElement>(null);
  const topRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ y: number; height: number } | null>(null);

  useEffect(() => {
    const measure = () => {
      if (box.current && topRef.current) setShown(Math.round((topRef.current.offsetHeight / box.current.offsetHeight) * 100) || 0);
    };
    const ro = new ResizeObserver(measure);
    ro.observe(box.current!);
    ro.observe(topRef.current!);
    return () => { ro.disconnect(); document.body.classList.remove('resizing-y'); };
  }, []);

  const set = (next: number | null) => {
    const value = next === null ? null : Math.min(99, Math.max(1, +next.toFixed(1)));
    setShare(value);
    if (value === null) localStorage.removeItem(storageKey);
    else localStorage.setItem(storageKey, String(value));
  };
  // Steps start from the size on screen, so a key always moves the divider at once.
  const step = (by: number) => set(((topRef.current!.offsetHeight + by) / box.current!.offsetHeight) * 100);

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { y: e.clientY, height: topRef.current!.offsetHeight };
    // Without this the YouTube frame takes the pointer as it passes over.
    document.body.classList.add('resizing-y');
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (drag.current) set(((drag.current.height + e.clientY - drag.current.y) / box.current!.offsetHeight) * 100);
  };
  const onDragEnd = () => {
    if (!drag.current) return;
    drag.current = null;
    document.body.classList.remove('resizing-y');
    onResized?.();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowUp') step(-40);
    else if (e.key === 'ArrowDown') step(40);
    else if (e.key === 'Home') set(1);
    else if (e.key === 'End') set(99);
    else return;
    e.preventDefault();
    onResized?.();
  };

  return (
    <div className="split" ref={box} style={share === null ? undefined : { ['--top' as string]: `${share}%` }}>
      <div className="split-top" ref={topRef}>{top}</div>
      <div
        className="split-bar"
        role="separator"
        aria-orientation="horizontal"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={shown}
        tabIndex={0}
        title={t('Drag to resize · double-click to reset')}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onLostPointerCapture={onDragEnd}
        onDoubleClick={() => { set(null); onResized?.(); }}
        onKeyDown={onKeyDown}
      ><span /></div>
      {bottom}
    </div>
  );
}
