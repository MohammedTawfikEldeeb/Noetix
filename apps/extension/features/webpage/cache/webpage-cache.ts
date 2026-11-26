import { canonicalUrl } from '../../../shared/utils/url';
import { sha256 } from '../../../shared/utils/text';
import { patchContentArtifacts, patchContentUserData } from '../../content/cache/content-cache.client';
import type { ArtifactPatch, ContentArtifacts } from '../../content/cache/content-cache.types';
import type { WebpageContent } from '../../content/services/content.api';
import { resourceKeyFor, type ResourceKey } from '../../content/types/content.types';
import { buildCachedSummary, selectCachedSummary, selectShowableSummary } from '../../summaries/cache/summary-cache';

/** Webpage-specific cache policy on top of the shared content cache. */

/** Mirrors the backend's text cap so cached and stored text agree. */
export const MAX_WEBPAGE_TEXT_CHARS = 160_000;

/**
 * Stable webpage identity: canonical URL (no fragment, no tracking params,
 * lower-case host) and its SHA-256, which is the backend `source_id`.
 */
export async function webpageIdentity(rawUrl: string): Promise<{ url: string; pageId: string }> {
  const url = canonicalUrl(rawUrl);
  return { url, pageId: await sha256(url) };
}

export function webpageResourceKey(pageId: string): ResourceKey {
  return resourceKeyFor({ sourceType: 'webpage', sourceId: pageId });
}

/** Hash of extracted text; a mismatch means the page content changed. */
export function webpageContentHash(text: string): Promise<string> {
  return sha256(text.slice(0, MAX_WEBPAGE_TEXT_CHARS));
}

/** True when cached page text exists and matches what was just extracted. */
export function isCachedPageCurrent(artifacts: ContentArtifacts | null | undefined, contentHash: string): boolean {
  return Boolean(artifacts?.webpage && artifacts.metadata.contentId && artifacts.webpage.contentHash === contentHash);
}

export function cachedPageSummary(artifacts: ContentArtifacts | null | undefined, request: { summaryType: string; language: string }): string {
  if (!artifacts?.webpage) return '';
  return selectCachedSummary(artifacts, { ...request, sourceVersion: null }) ?? '';
}

/** Like `cachedPageSummary`, falling back to a saved summary in another language. */
export function showablePageSummary(artifacts: ContentArtifacts | null | undefined, request: { summaryType: string; language: string }) {
  if (!artifacts?.webpage) return null;
  return selectShowableSummary(artifacts, { ...request, sourceVersion: null });
}

export function cachedSelectionSummaries(artifacts: ContentArtifacts | null | undefined, language: string) {
  return artifacts?.selectionSummaries[language] ?? [];
}

/** Mirrors a backend page response into the artifact cache and the user-data mirror. */
export async function cacheWebpageContent(
  userId: string,
  saved: WebpageContent,
  request: { summaryType: string; language: string; contentHash: string; extractedText: string },
): Promise<void> {
  const key = webpageResourceKey(saved.page_id);
  const patches: ArtifactPatch[] = [
    { op: 'setMetadata', metadata: { contentId: saved.id, title: saved.title, sourceUrl: saved.url } },
    {
      op: 'setWebpage',
      webpage: { url: saved.url, pageId: saved.page_id, text: request.extractedText.slice(0, MAX_WEBPAGE_TEXT_CHARS), contentHash: request.contentHash },
    },
    { op: 'setSelectionSummaries', language: request.language, items: saved.selection_summaries },
  ];
  if (saved.summary?.text) {
    patches.push({
      op: 'putSummary',
      // Filed under the language it is written in, which may not be the current preference.
      summary: buildCachedSummary({
        ...request,
        language: saved.summary.output_language === undefined ? request.language : saved.summary.output_language ?? 'auto',
        sourceVersion: request.contentHash,
        text: saved.summary.text,
      }),
    });
  }
  await Promise.all([
    patchContentArtifacts(userId, key, patches),
    patchContentUserData(userId, key, [{
      op: 'replace', contentId: saved.id, notes: saved.notes, highlights: saved.highlights, conversations: saved.conversations,
    }]),
  ]);
}
