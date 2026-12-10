import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Maximize2, Minimize2, X } from 'lucide-react';
import { getDeck, itemPath, sourceLink, type SavedDeck } from './decks.api';
import { SlideFrame, useSize } from './SlideFrame';

/** Full-window presentation: arrows, space or a click to advance, F for full screen, Esc to leave. */
export function PresentPage({ token, sourceType, sourceId, deckId }: { token: string; sourceType: string; sourceId: string; deckId: string }) {
  const [saved, setSaved] = useState<SavedDeck | null>(null);
  const [error, setError] = useState('');
  const [index, setIndex] = useState(0);
  const [fullscreen, setFullscreen] = useState(false);
  const [idle, setIdle] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [measure, size] = useSize();
  const linkFor = useMemo(() => sourceLink(sourceType, sourceId), [sourceType, sourceId]);
  const editorHref = `${itemPath(sourceType, sourceId)}/slides/${encodeURIComponent(deckId)}`;
  const total = saved?.deck.slides.length ?? 0;

  useEffect(() => {
    let cancelled = false;
    getDeck(token, deckId).then((loaded) => { if (!cancelled) setSaved(loaded); })
      .catch((cause: unknown) => { if (!cancelled) setError(cause instanceof Error ? cause.message : 'Could not open these slides.'); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deckId]);

  useEffect(() => {
    if (saved) document.title = `${saved.deck.title} · Noetix`;
  }, [saved]);

  useEffect(() => {
    const onChange = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void rootRef.current?.requestFullscreen?.().catch(() => undefined);
  };
  const leave = () => {
    window.history.pushState({}, '', editorHref);
    window.dispatchEvent(new PopStateEvent('popstate'));
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const step = ['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter'].includes(event.key) ? 1
        : ['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'].includes(event.key) ? -1 : 0;
      if (step) { event.preventDefault(); setIndex((current) => Math.min(total - 1, Math.max(0, current + step))); return; }
      if (event.key === 'Home') setIndex(0);
      else if (event.key === 'End') setIndex(Math.max(0, total - 1));
      else if (event.key.toLowerCase() === 'f') toggleFullscreen();
      else if (event.key === 'Escape' && !document.fullscreenElement) leave();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [total]);

  // The controls fade out while the mouse rests.
  useEffect(() => {
    let timer = window.setTimeout(() => setIdle(true), 2_500);
    const wake = () => { setIdle(false); window.clearTimeout(timer); timer = window.setTimeout(() => setIdle(true), 2_500); };
    window.addEventListener('mousemove', wake);
    return () => { window.clearTimeout(timer); window.removeEventListener('mousemove', wake); };
  }, []);

  const width = Math.max(320, Math.min(size.width, Math.floor((size.height * 16) / 9)));

  return (
    <div className={`deck-present${idle ? ' is-idle' : ''}`} ref={(element) => { rootRef.current = element; measure(element); }}>
      {error && <div className="deck-present-message" role="alert">{error} <a href={editorHref}>Back</a></div>}
      {!saved && !error && <div className="deck-present-message">Loading…</div>}
      {saved && size.width > 0 && (
        <div
          className="deck-present-slide"
          onClick={(event) => {
            if ((event.target as HTMLElement).closest('a')) return;
            const rect = event.currentTarget.getBoundingClientRect();
            const back = event.clientX - rect.left < rect.width * 0.25;
            setIndex((current) => Math.min(total - 1, Math.max(0, current + (back ? -1 : 1))));
          }}
        >
          <SlideFrame key={index} deck={saved.deck} index={index} width={width} animate linkFor={linkFor}/>
        </div>
      )}
      {saved && (
        <div className="deck-present-controls">
          <button type="button" onClick={() => setIndex((current) => Math.max(0, current - 1))} disabled={index === 0} aria-label="Previous slide"><ChevronLeft size={18}/></button>
          <span>{index + 1} / {total}</span>
          <button type="button" onClick={() => setIndex((current) => Math.min(total - 1, current + 1))} disabled={index >= total - 1} aria-label="Next slide"><ChevronRight size={18}/></button>
          <button type="button" onClick={toggleFullscreen} aria-label={fullscreen ? 'Exit full screen' : 'Full screen'} title="Full screen (F)">{fullscreen ? <Minimize2 size={16}/> : <Maximize2 size={16}/>}</button>
          <button type="button" onClick={leave} aria-label="Leave presentation" title="Leave (Esc)"><X size={16}/></button>
        </div>
      )}
    </div>
  );
}
