import * as highlightsApi from '../../highlights/services/highlights.api';
import * as notesApi from '../../notes/services/notes.api';
import { mutateGuestPage, readGuestPage } from './guest-page.client';
import { isLocalId } from './guest-page.types';

export type GuestPageImportResult = { imported: number; failed: number };

/**
 * Moves highlights and notes a user made on a page while signed out into
 * their account.
 *
 * Each item is removed from the device only after the backend accepted it, so
 * a failure or interruption never loses anything: what was not moved stays
 * local and is retried the next time the page opens. Highlight uploads are
 * idempotent (the backend upserts by text + anchor); notes are not, which is
 * why each is deleted locally right after it is saved.
 */
export async function importGuestPageData(
  apiBase: string,
  contentId: string,
  page: { pageId: string; url: string; title: string },
): Promise<GuestPageImportResult> {
  const guest = await readGuestPage(page.pageId).catch(() => null);
  const result: GuestPageImportResult = { imported: 0, failed: 0 };
  if (!guest) return result;

  for (const highlight of guest.highlights.filter((item) => isLocalId(item.id))) {
    try {
      await highlightsApi.saveHighlight(apiBase, contentId, {
        selected_text: highlight.selected_text,
        color: highlight.color,
        anchor_data: highlight.anchor_data,
      });
      await mutateGuestPage(page, { op: 'removeHighlight', highlightId: highlight.id });
      result.imported += 1;
    } catch (error) {
      result.failed += 1;
      console.warn('[Noetix] Could not move a guest highlight into the account:', error instanceof Error ? error.message : error);
    }
  }

  for (const note of guest.notes.filter((item) => isLocalId(item.id))) {
    try {
      await notesApi.createNote(apiBase, contentId, { body: note.body, source_text: note.source_text ?? null });
      await mutateGuestPage(page, { op: 'removeNote', noteId: note.id });
      result.imported += 1;
    } catch (error) {
      result.failed += 1;
      console.warn('[Noetix] Could not move a guest note into the account:', error instanceof Error ? error.message : error);
    }
  }
  return result;
}
