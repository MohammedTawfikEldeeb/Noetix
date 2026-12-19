import { useCallback, useRef } from 'react';
import type { SummaryState } from './StudyPanel';

/**
 * The summaries already shown for one item, by detail level, so switching back to a level is
 * instant. A new `item` forgets them. A level not held here is asked of the server, which
 * returns a saved summary without charging for it.
 */
export function useSummaryMemory(item: object | null, level: string, summary: SummaryState) {
  const memory = useRef({ item, texts: new Map<string, string>() });
  if (memory.current.item !== item) memory.current = { item, texts: new Map() };
  if (item && summary.text && !summary.busy && !summary.error) memory.current.texts.set(level, summary.text);
  return useCallback((wanted: string) => memory.current.texts.get(wanted), []);
}
