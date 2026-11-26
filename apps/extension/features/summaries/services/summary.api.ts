import { readJson } from '../../../infrastructure/api/api-errors';
import { readTextStream } from '../../../infrastructure/api/sse';
import { apiFetch, authenticatedFetch } from '../../auth/services/auth.service';
import { publishUsageFrom } from '../../../infrastructure/api/usage-events';
import { withSelectedModel } from '../../models/services/model-request';

/**
 * POST /summaries/stream — video summary (guest or signed in). Returns the full text.
 * The transcript is not sent: the backend reads the copy it already has (the user's library,
 * or its shared cache for guests), which saves uploading it on every request.
 */
export async function streamVideoSummary(
  apiBase: string,
  input: { videoTitle: string; sourceUrl: string; summaryType: string; forceRegenerate: boolean; userId?: string | null },
  onDelta: (text: string) => void,
): Promise<string> {
  const response = await apiFetch(apiBase, '/summaries/stream', await withSelectedModel({
    method: 'POST',
    body: JSON.stringify({
      video_title: input.videoTitle,
      source_url: input.sourceUrl,
      summary_type: input.summaryType,
      force_regenerate: input.forceRegenerate,
    }),
  }, input.userId));
  return readTextStream(response, onDelta, { fallbackError: 'Summary request failed' });
}

/**
 * POST /summaries/webpage/stream — page summary, or a selection summary when
 * `selectionText` is set. The backend saves the result in `summaries`.
 */
export async function streamWebpageSummary(
  apiBase: string,
  input: { contentId: string; selectionText?: string | null; summaryType: string; forceRegenerate: boolean; userId?: string | null },
  onDelta: (text: string) => void,
): Promise<string> {
  const response = await authenticatedFetch(apiBase, '/summaries/webpage/stream', await withSelectedModel({
    method: 'POST',
    body: JSON.stringify({
      content_id: input.contentId,
      selection_text: input.selectionText || null,
      summary_type: input.summaryType,
      force_regenerate: input.forceRegenerate,
    }),
  }, input.userId));
  return readTextStream(response, onDelta, { fallbackError: 'Could not summarize this text' });
}

/** POST /summaries/questions — suggested chat questions for a video (transcript read server-side). */
export async function fetchQuestionSuggestions(
  apiBase: string,
  input: { videoTitle: string; sourceUrl: string; userId?: string | null },
): Promise<Array<{ question?: string; context?: string }>> {
  const response = await apiFetch(apiBase, '/summaries/questions', await withSelectedModel({
    method: 'POST',
    body: JSON.stringify({ video_title: input.videoTitle, source_url: input.sourceUrl }),
  }, input.userId));
  const result = await readJson<{ questions?: Array<{ question?: string; context?: string }> }>(response, 'Question suggestions failed');
  publishUsageFrom(result);
  if (!result.questions) throw new Error('Question suggestions failed.');
  return result.questions;
}
