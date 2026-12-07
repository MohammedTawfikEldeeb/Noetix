import { useCallback, useEffect, useRef, useState } from 'react';
import { createTranscriptHighlighter, type TranscriptHighlighterHost } from '../../highlights/ui/transcript-highlighter';

/**
 * The side panel's side of transcript highlighting. `host` is read through a ref, so the
 * highlighter (plain DOM, created once) always sees the current video's data.
 */
export function useTranscriptHighlighter(host: Omit<TranscriptHighlighterHost, 'list' | 'selection'> & { onClickRow: (index: number) => void }) {
  const latest = useRef(host);
  latest.current = host;
  const listRef = useRef<HTMLElement | null>(null);
  const [highlighter] = useState(() => createTranscriptHighlighter(document, {
    data: () => latest.current.data(),
    list: () => listRef.current,
    selection: () => window.getSelection(),
    lastColor: () => latest.current.lastColor(),
    save: (request) => latest.current.save(request),
    remove: (id) => latest.current.remove(id),
  }));

  /** Where the color bar lives. */
  const barSlot = useCallback((slot: HTMLElement | null) => { slot?.appendChild(highlighter.element); }, [highlighter]);

  useEffect(() => {
    let pressed: Element | null = null;
    const onPress = (event: MouseEvent) => {
      const target = event.target as Element;
      pressed = event.button === 0 && listRef.current?.contains(target) ? target : null;
    };
    const onRelease = () => {
      const target = pressed;
      pressed = null;
      if (!target) return;
      // The selection settles after the event.
      window.setTimeout(() => {
        // A plain click on a line (not a selection, not a saved highlight) plays it.
        if (highlighter.handleRelease() || !window.getSelection()?.isCollapsed) return;
        const row = target.closest<HTMLElement>('[data-segment-index]');
        if (row) latest.current.onClickRow(Number(row.dataset.segmentIndex));
      });
    };
    window.addEventListener('mousedown', onPress, true);
    window.addEventListener('mouseup', onRelease, true);
    return () => {
      window.removeEventListener('mousedown', onPress, true);
      window.removeEventListener('mouseup', onRelease, true);
    };
  }, [highlighter]);

  return { highlighter, listRef, barSlot };
}
