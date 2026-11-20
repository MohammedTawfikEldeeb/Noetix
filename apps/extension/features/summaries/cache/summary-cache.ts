import type { CachedSummary, ContentArtifacts } from '../../content/cache/content-cache.types';

/**
 * Version of the summary prompts/format the client expects. Bump it when the
 * backend's summary prompts change shape so stale generations are not reused.
 */
export const SUMMARY_GENERATION_VERSION = 1;

export type SummaryRequestKey = {
  summaryType: string;
  language: string;
};

/**
 * Cache key for a generated summary. A video ID alone is never enough: the
 * same content has distinct summaries per type, output language and scope.
 */
export function summaryArtifactKey(summary: SummaryRequestKey & { scope?: 'page' }): string {
  return `${summary.scope ?? 'page'}:${summary.summaryType}:${summary.language || 'auto'}`;
}

export function buildCachedSummary(
  request: SummaryRequestKey & { sourceVersion: string | null; text: string },
  now = Date.now(),
): CachedSummary {
  return {
    scope: 'page',
    summaryType: request.summaryType,
    language: request.language || 'auto',
    sourceVersion: request.sourceVersion,
    generationVersion: SUMMARY_GENERATION_VERSION,
    text: request.text,
    savedAt: now,
  };
}

/**
 * Returns a cached summary's text only if it still matches the request:
 * same type, language and scope (the key), the current generation version,
 * and — when `sourceVersion` is provided — the same source version.
 * Pass `null` to skip the source-version check (e.g. for webpages where
 * minor content changes should not hide a valid summary).
 */
export function selectCachedSummary(
  artifacts: Pick<ContentArtifacts, 'summaries'> | null | undefined,
  request: SummaryRequestKey & { sourceVersion: string | null },
): string | null {
  const summary = artifacts?.summaries[summaryArtifactKey(request)];
  if (!summary || !summary.text) return null;
  if (summary.generationVersion !== SUMMARY_GENERATION_VERSION) return null;
  if (request.sourceVersion !== null && summary.sourceVersion !== request.sourceVersion) return null;
  return summary.text;
}
