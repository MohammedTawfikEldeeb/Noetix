import { readJson } from '../../../infrastructure/api/api-errors';
import { readTextStream } from '../../../infrastructure/api/sse';
import { apiFetch, authenticatedFetch } from '../../auth/services/auth.service';
import { publishCreditsFrom } from '../../../infrastructure/api/credit-events';
import { withSelectedModel } from '../../models/services/model-request';
import type { Segment } from '../../transcripts/types/transcript.types';

const transcriptPayload = (segments: readonly Segment[]) => segments.map(({ text, start_seconds }) => ({ text, start_seconds }));

/** POST /summaries/stream — video summary (guest or signed in). Returns the full text. */
export async function streamVideoSummary(
  apiBase: string,
  input: { videoTitle: string; sourceUrl: string; summaryType: string; forceRegenerate: boolean; transcript: readonly Segment[] },
  onDelta: (text: string) => void,
): Promise<string> {
  const response = await apiFetch(apiBase, '/summaries/stream', await withSelectedModel({
    method: 'POST',
    body: JSON.stringify({
      video_title: input.videoTitle,
      source_url: input.sourceUrl,
      summary_type: input.summaryType,
      force_regenerate: input.forceRegenerate,
      transcript: transcriptPayload(input.transcript),
    }),
  }));
  return readTextStream(response, onDelta, { fallbackError: 'Summary request failed' });
}

/**
 * POST /summaries/webpage/stream — page summary, or a selection summary when
 * `selectionText` is set. The backend saves the result in `summaries`.
 */
export async function streamWebpageSummary(
  apiBase: string,
  input: { contentId: string; selectionText?: string | null; summaryType: string; forceRegenerate: boolean },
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
  }));
  return readTextStream(response, onDelta, { fallbackError: 'Could not summarize this text' });
}

/** POST /summaries/questions — suggested chat questions for a video. */
export async function fetchQuestionSuggestions(
  apiBase: string,
  input: { videoTitle: string; transcript: readonly Segment[] },
): Promise<Array<{ question?: string; context?: string }>> {
  const response = await apiFetch(apiBase, '/summaries/questions', await withSelectedModel({
    method: 'POST',
    body: JSON.stringify({ video_title: input.videoTitle, transcript: transcriptPayload(input.transcript) }),
  }));
  const result = await readJson<{ questions?: Array<{ question?: string; context?: string }> }>(response, 'Question suggestions failed');
  publishCreditsFrom(result);
  if (!result.questions) throw new Error('Question suggestions failed.');
  return result.questions;
}
