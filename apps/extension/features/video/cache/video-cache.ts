import { cacheInBackground, patchContentArtifacts, patchContentUserData } from '../../content/cache/content-cache.client';
import type { ArtifactPatch, ContentArtifacts } from '../../content/cache/content-cache.types';
import type { YoutubeContent } from '../../content/services/content.api';
import { resourceKeyFor, type ResourceKey } from '../../content/types/content.types';
import { buildCachedSummary, selectCachedSummary, selectShowableSummary } from '../../summaries/cache/summary-cache';
import type { Segment, Transcript } from '../../transcripts/types/transcript.types';
import { transcriptFingerprint } from '../../transcripts/utils/transcript.utils';

/** YouTube-specific cache policy on top of the shared content cache. */

export function videoResourceKey(videoId: string): ResourceKey {
  return resourceKeyFor({ sourceType: 'youtube', sourceId: videoId });
}

/** The summary to show for a video, valid only for the cached transcript version. */
export function cachedVideoSummary(artifacts: ContentArtifacts | null | undefined, request: { summaryType: string; language: string }): string {
  return selectCachedSummary(artifacts, {
    ...request,
    sourceVersion: transcriptFingerprint(artifacts?.transcript?.segments ?? []),
  }) ?? '';
}

/** Like `cachedVideoSummary`, falling back to a saved summary in another language. */
export function showableVideoSummary(artifacts: ContentArtifacts | null | undefined, request: { summaryType: string; language: string }) {
  return selectShowableSummary(artifacts, {
    ...request,
    sourceVersion: transcriptFingerprint(artifacts?.transcript?.segments ?? []),
  });
}

export function cacheVideoTranscript(userId: string, videoId: string, transcript: Transcript, title?: string): void {
  const patches: ArtifactPatch[] = [{ op: 'setTranscript', transcript }];
  if (title) patches.unshift({ op: 'setMetadata', metadata: { title } });
  cacheInBackground(patchContentArtifacts(userId, videoResourceKey(videoId), patches), 'video transcript');
}

/** Caches a generated summary keyed by type, language and the transcript it came from. */
export function cacheVideoSummary(userId: string, videoId: string, request: { summaryType: string; language: string; transcript: readonly Segment[]; text: string }): void {
  const summary = buildCachedSummary({
    summaryType: request.summaryType,
    language: request.language,
    sourceVersion: transcriptFingerprint(request.transcript),
    text: request.text,
  });
  cacheInBackground(patchContentArtifacts(userId, videoResourceKey(videoId), [{ op: 'putSummary', summary }]), 'video summary');
}

/**
 * Mirrors the user's saved copy of a video: regenerable parts go to the
 * artifact cache, backend-owned notes/conversations to the user-data mirror.
 */
export async function cacheYoutubeContent(
  userId: string,
  videoId: string,
  saved: YoutubeContent,
  request: { summaryType: string; language: string; fallbackTitle: string },
): Promise<void> {
  const key = videoResourceKey(videoId);
  const segments = saved.transcript?.segments ?? [];
  const patches: ArtifactPatch[] = [{
    op: 'setMetadata',
    metadata: { contentId: saved.id, title: saved.title ?? request.fallbackTitle, sourceUrl: saved.url, author: saved.author ?? null },
  }];
  if (segments.length) patches.push({ op: 'setTranscript', transcript: { language: saved.transcript?.language ?? null, segments } });
  if (saved.summary?.text) {
    patches.push({
      op: 'putSummary',
      summary: buildCachedSummary({
        // The backend returns the summary for the user's saved preferences.
        summaryType: saved.summary.type ?? request.summaryType,
        language: saved.summary.output_language ?? 'auto',
        sourceVersion: transcriptFingerprint(segments),
        text: saved.summary.text,
      }),
    });
  }
  await Promise.all([
    patchContentArtifacts(userId, key, patches),
    patchContentUserData(userId, key, [{ op: 'replace', contentId: saved.id, notes: saved.notes, highlights: saved.highlights, conversations: saved.conversations }]),
  ]);
}
