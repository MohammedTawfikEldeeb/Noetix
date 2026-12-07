import type { Highlight, HighlightColor } from '../../highlights/types/highlight.types';
import type { Note } from '../../notes/types/note.types';
import type { Segment } from '../../transcripts/types/transcript.types';

/** Contract between the YouTube overlay (which cannot sign requests) and the background. */
export const VIDEO_HIGHLIGHT_MESSAGES = {
  load: 'NOETIX_VIDEO_HIGHLIGHTS_LOAD',
  save: 'NOETIX_VIDEO_HIGHLIGHTS_SAVE',
  remove: 'NOETIX_VIDEO_HIGHLIGHTS_REMOVE',
} as const;

/** Broadcast after highlights change, so the other surface showing this video reloads. */
export const VIDEO_HIGHLIGHTS_CHANGED = 'NOETIX_VIDEO_HIGHLIGHTS_CHANGED';

export type VideoHighlightsState =
  | { status: 'signed_out' }
  | { status: 'no_transcript' }
  | { status: 'limit'; message: string }
  | { status: 'ready'; contentId: string; segments: Segment[]; highlights: Highlight[]; notes: Note[]; color: HighlightColor };
