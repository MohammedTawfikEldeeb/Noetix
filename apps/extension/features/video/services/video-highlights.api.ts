import { deleteHighlight, saveHighlight } from '../../highlights/services/highlights.api';
import type { Highlight } from '../../highlights/types/highlight.types';
import type { HighlightSaveRequest } from '../../highlights/ui/transcript-highlighter';
import { videoRange } from '../../highlights/utils/highlight.utils';
import { createNote, deleteNote, updateNote } from '../../notes/services/notes.api';
import type { Note } from '../../notes/types/note.types';

export type SavedVideoHighlight = {
  highlight: Highlight;
  /** The annotation as it now is, when it was written or changed. */
  note: Note | null;
  removedNoteId: string | null;
};

/** Saves the highlight, then brings its annotation in line with what the user typed. */
export async function saveVideoHighlight(apiBase: string, contentId: string, request: HighlightSaveRequest): Promise<SavedVideoHighlight> {
  const { selected_text, anchor_data, color, note: body, noteId } = request;
  const highlight = await saveHighlight(apiBase, contentId, { selected_text, color, anchor_data });
  // Retrying after a failed note is safe: posting the same passage again updates it.
  if (!body) {
    if (noteId) await deleteNote(apiBase, noteId);
    return { highlight, note: null, removedNoteId: noteId };
  }
  const note = noteId
    ? await updateNote(apiBase, noteId, body)
    : await createNote(apiBase, contentId, { body, start_seconds: videoRange(highlight.anchor_data)?.start ?? null, source_text: highlight.selected_text });
  return { highlight, note, removedNoteId: null };
}

export const removeVideoHighlight = deleteHighlight;
