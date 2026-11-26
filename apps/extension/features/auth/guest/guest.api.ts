import { readJson } from '../../../infrastructure/api/api-errors';
import { readTextStream } from '../../../infrastructure/api/sse';
import type { ChatMessageItem } from '../../chat/types/chat.types';
import { apiFetch } from '../services/auth.service';

/**
 * The backend's signed-out AI endpoints (app/routes/guest.py). Each spends one of the guest's
 * few uses and answers `sign_in_required` once they are gone.
 */

const MAX_PAGE_CHARS = 160_000;

const post = (apiBase: string, path: string, body: unknown) => apiFetch(apiBase, path, { method: 'POST', body: JSON.stringify(body) });

export async function streamGuestWebpageSummary(
  apiBase: string,
  input: { title: string; url: string; text: string; selectionText?: string | null; summaryType: string },
  onDelta: (text: string) => void,
): Promise<string> {
  const response = await post(apiBase, '/guest/webpage/summary/stream', {
    title: input.title.slice(0, 500),
    url: input.url.slice(0, 2_000),
    text: input.text.slice(0, MAX_PAGE_CHARS),
    selection_text: input.selectionText?.slice(0, 20_000) || null,
    summary_type: input.summaryType === 'quick' ? 'quick' : 'detailed',
  });
  return readTextStream(response, onDelta, { fallbackError: 'Could not summarize this text' });
}

type NoteDraft = { body: string; source_text: string };

export async function draftGuestWebpageNote(apiBase: string, input: { title: string; text: string; instruction: string }): Promise<NoteDraft> {
  const response = await post(apiBase, '/guest/webpage/note-draft', {
    title: input.title.slice(0, 500), text: input.text.slice(0, MAX_PAGE_CHARS), instruction: input.instruction,
  });
  return readJson<NoteDraft>(response, 'Could not draft this note');
}

export async function draftGuestVideoNote(apiBase: string, input: { videoId: string; startSeconds: number; instruction: string }): Promise<NoteDraft> {
  const response = await post(apiBase, '/guest/video/note-draft', {
    video_id: input.videoId, start_seconds: input.startSeconds, instruction: input.instruction,
  });
  return readJson<NoteDraft>(response, 'Could not draft this note');
}

/** One chat turn about a webpage (`pageText`) or the guest's video (`videoId`). */
export async function streamGuestChat(
  apiBase: string,
  input: { body: string; title: string; history: ChatMessageItem[] } & ({ videoId: string } | { pageText: string }),
  onDelta: (text: string) => void,
): Promise<string> {
  const response = await post(apiBase, '/guest/chat/stream', {
    body: input.body.slice(0, 4_000),
    title: input.title.slice(0, 500),
    ...('videoId' in input ? { video_id: input.videoId } : { page_text: input.pageText.slice(0, MAX_PAGE_CHARS) }),
    history: input.history.filter((turn) => turn.body.trim()).slice(-4).map((turn) => ({ role: turn.role, body: turn.body.slice(0, 8_000) })),
  });
  return readTextStream(response, onDelta, { fallbackError: 'Chat request failed' });
}
