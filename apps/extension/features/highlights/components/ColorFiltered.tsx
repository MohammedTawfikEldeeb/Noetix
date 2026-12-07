import { useState, type ReactNode } from 'react';
import { HIGHLIGHT_COLORS, type Highlight, type HighlightColor } from '../types/highlight.types';

/** The "All · colors" row above a Highlights list; hands the list what to show. */
export function ColorFiltered({ highlights, children }: { highlights: readonly Highlight[]; children: (shown: Highlight[]) => ReactNode }) {
  const [filter, setFilter] = useState<HighlightColor | null>(null);
  const used = HIGHLIGHT_COLORS.filter((color) => highlights.some((item) => item.color === color));
  // A filter whose last highlight is gone no longer applies.
  const active = filter && used.includes(filter) ? filter : null;

  return <>
    {used.length > 1 && <div className="highlight-filter" role="group" aria-label="Filter by color">
      <button type="button" aria-pressed={!active} onClick={() => setFilter(null)}>All</button>
      {used.map((color) => <button key={color} type="button" className={`dot ${color}`} aria-pressed={active === color} aria-label={`Only ${color}`} title={color} onClick={() => setFilter(color)}/>)}
    </div>}
    {children(highlights.filter((item) => !active || item.color === active))}
  </>;
}
