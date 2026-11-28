import { readJson } from '../../../infrastructure/api/api-errors';
import { authenticatedFetch } from '../../auth/services/auth.service';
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
  notes?: Note[];
};

const RETRY_DELAYS_MS = [800, 2_500];

/**
 * A read of saved data that rides out a brief failure: a network that is just waking up, or a
 * server still starting. Without it one failed request left the panel looking unsaved.
 */
async function getSaved(apiBase: string, path: string): Promise<Response> {
  for (let attempt = 0; ; attempt += 1) {
    const delay = RETRY_DELAYS_MS[attempt];
    try {
      const response = await authenticatedFetch(apiBase, path);
      if (response.status < 500 || delay === undefined) return response;
    } catch (error) {
      // `fetch` rejects with a TypeError when the request never got an answer.
      if (!(error instanceof TypeError) || delay === undefined) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, delay));
  }
}

/** The user's saved copy of a video, or `null` when it is not in their library yet. */
export async function getYoutubeContent(apiBase: string, videoId: string): Promise<YoutubeContent | null> {
  const response = await getSaved(apiBase, `/content/youtube/${encodeURIComponent(videoId)}`);
  if (response.status === 404) return null;
  const content = await readJson<YoutubeContent>(response, 'Could not load this video');
  return { ...content, notes: content.notes ?? [], conversations: content.conversations ?? [] };
}

const toWebpage = (page: WebpageContent): WebpageContent => ({
  ...page,
  notes: page.notes ?? [],
  selection_summaries: page.selection_summaries ?? [],
  conversations: page.conversations ?? [],
  highlights: (page.highlights ?? []).map(toHighlight),
});

export async function getWebpage(apiBase: string, pageId: string): Promise<WebpageContent | null> {
  const response = await getSaved(apiBase, `/content/webpage/${encodeURIComponent(pageId)}`);
  if (response.status === 404) return null;
  return toWebpage(await readJson<WebpageContent>(response, 'Could not load saved page data'));
}

/**
 * POST /content/webpage — stores the page text and returns the full saved page in the same
 * response, so saving a page costs one round trip instead of a POST followed by a GET.
 */
export async function saveAndLoadWebpage(apiBase: string, input: { url: string; title: string; extractedText: string }): Promise<WebpageContent> {
  const response = await authenticatedFetch(apiBase, '/content/webpage', {
    method: 'POST',
    body: JSON.stringify({ url: input.url, title: input.title, extracted_text: input.extractedText.slice(0, 160_000) }),
  });
  return toWebpage(await readJson<WebpageContent>(response, 'Could not save this page'));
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
