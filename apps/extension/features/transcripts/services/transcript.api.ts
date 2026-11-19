import { readSseStream } from '../../../infrastructure/api/sse';
import { apiFetch } from '../../auth/services/auth.service';
import type { Segment } from '../types/transcript.types';

export type TranscriptStreamResult = {
  content_id?: string;
  language?: string;
  segment_count?: number;
  title?: string;
};

/**
 * GET /transcripts/youtube/{video_id}/stream. Works signed out (guest) or in.
 * Streams `stage` messages and `chunk` segment batches, then a `result`.
 * Returns `null` if the stream ended without a result.
 */
export async function streamYoutubeTranscript(
  apiBase: string,
  videoId: string,
  handlers: { onStage: (message: string) => void; onChunk: (segments: Segment[]) => void },
): Promise<{ segments: Segment[]; result: TranscriptStreamResult } | null> {
  const response = await apiFetch(apiBase, `/transcripts/youtube/${encodeURIComponent(videoId)}/stream`);
  const segments: Segment[] = [];
  let result: TranscriptStreamResult | null = null;
  await readSseStream(response, (event) => {
    if (event.type === 'stage') handlers.onStage(typeof event.message === 'string' ? event.message : 'Loading transcript…');
    else if (event.type === 'chunk') {
      const chunk = Array.isArray(event.segments) ? event.segments as Segment[] : [];
      segments.push(...chunk);
      handlers.onChunk(chunk);
    } else if (event.type === 'result') {
      result = (event.data && typeof event.data === 'object' ? event.data : {}) as TranscriptStreamResult;
    }
  }, 'Transcript request failed');
  return result ? { segments, result } : null;
}
