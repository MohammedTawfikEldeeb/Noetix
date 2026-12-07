import type { Highlight } from '../../highlights/types/highlight.types';
import { videoRange } from '../../highlights/utils/highlight.utils';
import type { Note } from '../../notes/types/note.types';

/** A highlight's annotation is an ordinary note quoting it, taken inside its time range. */
export function noteForHighlight(highlight: Pick<Highlight, 'selected_text' | 'anchor_data'>, notes: readonly Note[]): Note | null {
  const range = videoRange(highlight.anchor_data);
  if (!range) return null;
  return notes.find((note) => note.source_text === highlight.selected_text
    && note.start_seconds != null && note.start_seconds >= range.start - 0.5 && note.start_seconds <= range.end + 0.5) ?? null;
}
