import { ensureOk, readJson } from '../../../infrastructure/api/api-errors';
import { authenticatedFetch } from '../../auth/services/auth.service';
import type { Highlight, HighlightCreateInput } from '../types/highlight.types';
import { toHighlight } from '../utils/highlight.utils';

/**
 * Backend `highlights` resource. POST is an upsert: posting the same
 * selected text + anchor again updates the color (that is how color changes
 * persist — there is no PATCH endpoint).
 *
 * The backend currently rejects highlights on YouTube content (400), so these
 * are used for webpages and PDFs.
 */

/** POST /content/{content_id}/highlights */
export async function saveHighlight(apiBase: string, contentId: string, input: HighlightCreateInput): Promise<Highlight> {
  const response = await authenticatedFetch(apiBase, `/content/${encodeURIComponent(contentId)}/highlights`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return toHighlight(await readJson<Highlight>(response, 'Could not save highlight'));
}

/** DELETE /content/highlights/{highlight_id} */
export async function deleteHighlight(apiBase: string, highlightId: string): Promise<void> {
  const response = await authenticatedFetch(apiBase, `/content/highlights/${encodeURIComponent(highlightId)}`, { method: 'DELETE' });
  await ensureOk(response, 'Could not remove highlight');
}
