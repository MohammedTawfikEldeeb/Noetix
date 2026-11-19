import { readJson } from '../../../infrastructure/api/api-errors';
import { readSseStream } from '../../../infrastructure/api/sse';
import { apiFetch, authenticatedFetch } from '../../auth/services/auth.service';
import type { ConversationSummary } from '../../chat/types/chat.types';
import type { Highlight } from '../../highlights/types/highlight.types';
import { toHighlight } from '../../highlights/utils/highlight.utils';
import type { Note } from '../../notes/types/note.types';
import type { Segment } from '../../transcripts/types/transcript.types';

/**
 * Backend `/content` endpoints (ContentItem-level reads and writes).
 * Shapes mirror `apps/backend/app/routes/content.py`.
 */

export type SavedSummary = { id: string; type?: string; text: string; output_language?: string | null };

/** GET /content/youtube/{video_id} */
export type YoutubeContent = {
  id: string;
  video_id?: string;
  url?: string;
  title?: string;
  author?: string | null;
  processing_status?: string;
  transcript: { language?: string | null; segments?: Segment[] } | null;
  summary: SavedSummary | null;
  notes: Note[];
  conversations: ConversationSummary[];
};

/** GET /content/webpage/{page_id} */
export type WebpageContent = {
  id: string;
  page_id: string;
  url: string;
  title: string;
  extracted_text: string;
  text_sha256: string;
  summary: SavedSummary | null;
  selection_summaries: { id: string; text: string; selected_text: string }[];
  notes: Note[];
  highlights: Highlight[];
  conversations: ConversationSummary[];
};

/** Guest result kept locally until the user signs in and imports it. */
export type PendingGuestResult = {
  source_url: string;
  title: string;
  author?: string | null;
  language?: string | null;
  transcript: Segment[];
  summary?: string;
};

/** The user's saved copy of a video, or `null` when it is not in their library yet. */
export async function getYoutubeContent(apiBase: string, videoId: string): Promise<YoutubeContent | null> {
  const response = await authenticatedFetch(apiBase, `/content/youtube/${encodeURIComponent(videoId)}`);
  if (response.status === 404) return null;
  const content = await readJson<YoutubeContent>(response, 'Could not load this video');
  return { ...content, notes: content.notes ?? [], conversations: content.conversations ?? [] };
}

/** POST /content/webpage — stores extracted text and returns the page identity. */
export async function upsertWebpage(apiBase: string, input: { url: string; title: string; extractedText: string }) {
  const response = await authenticatedFetch(apiBase, '/content/webpage', {
    method: 'POST',
    body: JSON.stringify({ url: input.url, title: input.title, extracted_text: input.extractedText.slice(0, 160_000) }),
  });
  return readJson<{ content_id: string; page_id: string; url: string; title: string; text_sha256: string }>(response, 'Could not save this page');
}

export async function getWebpage(apiBase: string, pageId: string): Promise<WebpageContent | null> {
  const response = await authenticatedFetch(apiBase, `/content/webpage/${encodeURIComponent(pageId)}`);
  if (response.status === 404) return null;
  const page = await readJson<WebpageContent>(response, 'Could not load saved page data');
  return { ...page, highlights: (page.highlights ?? []).map(toHighlight) };
}

/** Upserts page text when needed, then returns the full saved page. */
export async function saveAndLoadWebpage(apiBase: string, input: { url: string; title: string; extractedText: string }): Promise<WebpageContent> {
  const stored = await upsertWebpage(apiBase, input);
  const page = await getWebpage(apiBase, stored.page_id);
  if (!page) throw new Error('Could not load saved page data.');
  return page;
}

/** POST /content/import — saves a guest video to the signed-in user's library. */
export async function importGuestVideo(apiBase: string, pending: PendingGuestResult): Promise<{ content_id: string }> {
  const response = await authenticatedFetch(apiBase, '/content/import', {
    method: 'POST',
    body: JSON.stringify({
      source_url: pending.source_url,
      title: pending.title,
      author: pending.author,
      language: pending.language,
      transcript: pending.transcript,
      summary: pending.summary || null,
    }),
  });
  return readJson<{ content_id: string }>(response, 'Could not save this video');
}

type ProcessResult = { transcript_status?: string; warnings?: string[]; content?: string };

/** POST /content/process/stream — reports progress stages, then a result. */
export async function processContentStream(
  apiBase: string,
  body: Record<string, unknown>,
  handlers: { onStage: (message: string) => void; onResult: (result: ProcessResult) => void },
): Promise<void> {
  const response = await apiFetch(apiBase, '/content/process/stream', { method: 'POST', body: JSON.stringify(body) });
  await readSseStream(response, (event) => {
    if (event.type === 'stage') handlers.onStage(typeof event.message === 'string' ? event.message : 'Processing…');
    if (event.type === 'result' && event.data && typeof event.data === 'object') handlers.onResult(event.data as ProcessResult);
  }, 'Processing failed');
}
