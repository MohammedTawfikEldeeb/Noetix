import type { Note } from '../../notes/types/note.types';
import type { Segment } from '../../transcripts/types/transcript.types';
import { noteForHighlight } from '../../video/utils/highlight-notes';
import { buildVideoSelection, highlightAt, locateHighlight, type VideoSelection } from '../../video/utils/transcript-anchor';
import { formatTimestamp } from '../../../shared/utils/text';
import type { Highlight, HighlightColor } from '../types/highlight.types';
import { videoRange } from '../utils/highlight.utils';
import { createHighlightBar, type HighlightBar } from './highlight-bar';
import { clickedPoint, paintTranscript, selectedPoints } from './transcript-dom';

/**
 * Select a passage, pick a color, press "Add highlight". Owns the bar and the painting; the
 * host (side panel or YouTube overlay) owns the transcript rows and the saved data.
 */

export type HighlightSaveRequest = {
  selected_text: string;
  anchor_data: Highlight['anchor_data'];
  color: HighlightColor;
  note: string;
  /** The annotation being edited, if the highlight already has one. */
  noteId: string | null;
};

export type TranscriptData = { segments: readonly Segment[]; highlights: readonly Highlight[]; notes: readonly Note[] };

export type TranscriptHighlighterHost = {
  data: () => TranscriptData;
  /** The transcript rows, or `null` while they are not on screen. */
  list: () => Element | null;
  selection: () => Selection | null;
  lastColor: () => HighlightColor;
  save: (request: HighlightSaveRequest) => Promise<void>;
  remove: (highlightId: string) => Promise<void>;
};

type Draft = VideoSelection | { selected_text: string; anchor_data: Highlight['anchor_data'] };

export function createTranscriptHighlighter(doc: Document, host: TranscriptHighlighterHost) {
  let draft: Draft | null = null;
  let editingId: string | null = null;
  let color: HighlightColor = 'yellow';

  const paint = () => {
    const list = host.list();
    if (!list) return;
    const { segments, highlights } = host.data();
    const passages = highlights
      .filter((highlight) => highlight.id !== editingId)
      .map((highlight) => ({ color: highlight.color, slices: locateHighlight(segments, highlight) }));
    // The passage being picked, previewed in the chosen color.
    if (draft) passages.push({ color, slices: locateHighlight(segments, draft) });
    paintTranscript(list, passages);
  };

  const close = () => {
    draft = null;
    editingId = null;
    bar.hide();
    paint();
  };

  const open = (next: Draft, existing: Highlight | null) => {
    draft = next;
    editingId = existing?.id ?? null;
    color = existing?.color ?? host.lastColor();
    const range = videoRange(next.anchor_data);
    bar.show({
      mode: existing ? 'edit' : 'new',
      quote: next.selected_text,
      timeLabel: range ? `${formatTimestamp(range.start)} – ${formatTimestamp(range.end)}` : '',
      color,
      note: noteForHighlight(next, host.data().notes)?.body ?? '',
    });
    paint();
  };

  const run = async (work: () => Promise<void>) => {
    const started = draft;
    bar.setBusy(true);
    bar.setError('');
    try {
      await work();
      // The user may have picked another passage while this one was saving.
      if (draft === started) { host.selection()?.removeAllRanges(); close(); }
      else paint();
    } catch (error) {
      if (draft !== started) return;
      bar.setBusy(false);
      bar.setError(error instanceof Error ? error.message : 'Could not save the highlight.');
    }
  };

  const bar: HighlightBar = createHighlightBar(doc, {
    onColor: (next) => { color = next; paint(); },
    onSave: ({ color: picked, note }) => {
      if (!draft) return;
      const { selected_text, anchor_data } = draft;
      const noteId = noteForHighlight(draft, host.data().notes)?.id ?? null;
      void run(() => host.save({ selected_text, anchor_data, color: picked, note, noteId }));
    },
    onDelete: () => { const id = editingId; if (id) void run(() => host.remove(id)); },
    onCancel: () => { host.selection()?.removeAllRanges(); close(); },
  });

  const edit = (highlight: Highlight) => open({ selected_text: highlight.selected_text, anchor_data: highlight.anchor_data }, highlight);

  return {
    element: bar.element,
    paint,
    close,
    edit,
    /**
     * Call after a mouse release on the transcript. Returns true when it picked a passage or a
     * saved highlight, so the host should not also treat it as a click.
     */
    handleRelease(): boolean {
      const list = host.list();
      const selection = host.selection();
      if (!list || !selection?.rangeCount) return false;
      const range = selection.getRangeAt(0);
      const { segments, highlights } = host.data();
      if (selection.isCollapsed) {
        const point = clickedPoint(list, range);
        const found = point ? highlightAt(segments, highlights, point) : null;
        if (found) edit(found);
        return Boolean(found);
      }
      const points = selectedPoints(list, range);
      const picked = points ? buildVideoSelection(segments, points.start, points.end) : null;
      if (picked) open(picked, null);
      return Boolean(picked);
    },
    get open() { return bar.open; },
  };
}

export type TranscriptHighlighter = ReturnType<typeof createTranscriptHighlighter>;
