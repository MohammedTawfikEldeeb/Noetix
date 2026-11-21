import { withSelectedModel } from '../../models/services/model-request';
import { publishCreditsFrom } from '../../../infrastructure/api/credit-events';
import { ensureOk, readJson } from '../../../infrastructure/api/api-errors';
import { authenticatedFetch } from '../../auth/services/auth.service';
import type { Note, NoteCreateInput } from '../types/note.types';

/**
 * Backend `notes` resource. Notes are backend-owned: callers update local
 * state and cache mirrors only after these calls succeed. Ownership is
 * enforced server-side (`user_id` from the auth token).
 */

/** POST /content/{content_id}/notes */
export async function createNote(apiBase: string, contentId: string, input: NoteCreateInput): Promise<Note> {
  const response = await authenticatedFetch(apiBase, `/content/${encodeURIComponent(contentId)}/notes`, {
    method: 'POST',
    body: JSON.stringify({
      body: input.body,
      start_seconds: input.start_seconds ?? null,
      source_text: input.source_text || null,
      instruction: input.instruction || null,
    }),
  });
  return readJson<Note>(response, 'Could not save note');
}

/** PATCH /content/notes/{note_id} — only the body is editable. */
export async function updateNote(apiBase: string, noteId: string, body: string): Promise<Note> {
  const response = await authenticatedFetch(apiBase, `/content/notes/${encodeURIComponent(noteId)}`, {
    method: 'PATCH',
    body: JSON.stringify({ body }),
  });
  return readJson<Note>(response, 'Could not update note');
}

/** DELETE /content/notes/{note_id} */
export async function deleteNote(apiBase: string, noteId: string): Promise<void> {
  const response = await authenticatedFetch(apiBase, `/content/notes/${encodeURIComponent(noteId)}`, { method: 'DELETE' });
  await ensureOk(response, 'Could not delete note');
}

/** POST /content/{content_id}/notes/draft — AI draft around a video timestamp. */
export async function draftVideoNote(apiBase: string, contentId: string, input: { startSeconds: number; instruction: string }) {
  const response = await authenticatedFetch(apiBase, `/content/${encodeURIComponent(contentId)}/notes/draft`, await withSelectedModel({
    method: 'POST',
    body: JSON.stringify({ start_seconds: input.startSeconds, instruction: input.instruction }),
  }));
  const result = await readJson<{ body?: string; source_text?: string }>(response, 'Could not draft this note');
  publishCreditsFrom(result);
  if (!result.body) throw new Error('Could not draft this note.');
  return { body: result.body, source_text: result.source_text };
}

/** POST /content/webpage-note-draft — AI draft from a selection or the whole page. */
export async function draftWebpageNote(apiBase: string, input: { contentId: string; selectedText?: string | null; instruction?: string }) {
  const response = await authenticatedFetch(apiBase, '/content/webpage-note-draft', await withSelectedModel({
    method: 'POST',
    body: JSON.stringify({ content_id: input.contentId, selected_text: input.selectedText || null, instruction: input.instruction || undefined }),
  }));
  const result = await readJson<{ body: string; source_text: string }>(response, 'Could not draft this note');
  publishCreditsFrom(result);
  return result;
}
