/**
 * Unified content identity, mirroring the backend `content_items` table.
 *
 * A row there is unique per `(user_id, source_type, source_id)`:
 * - YouTube: `source_id` is the 11-character video id.
 * - Webpage: `source_id` is the SHA-256 of the canonical URL (the "page id").
 * - PDF: `source_id` is the SHA-256 of the file bytes (the "pdf id").
 *
 * The extension never invents a second identity: before the backend assigns a
 * `content_id` (UUID), a resource is addressed by its `(sourceType, sourceId)`.
 */
export type ContentSourceType = 'youtube' | 'webpage' | 'pdf';

export type ContentSource = {
  sourceType: ContentSourceType;
  sourceId: string;
};

/** Stable local key for a content source, e.g. `youtube:dQw4w9WgXcQ`. */
export type ResourceKey = `${ContentSourceType}:${string}`;

export function resourceKeyFor(source: ContentSource): ResourceKey {
  return `${source.sourceType}:${source.sourceId}`;
}

export function parseResourceKey(key: string): ContentSource | null {
  const match = key.match(/^(youtube|webpage|pdf):(.+)$/);
  return match ? { sourceType: match[1] as ContentSourceType, sourceId: match[2]! } : null;
}

export function isResourceKey(value: unknown): value is ResourceKey {
  return typeof value === 'string' && parseResourceKey(value) !== null;
}

/** Content metadata shared by every source type (subset of `content_items`). */
export type ContentMetadata = {
  /** Backend `content_items.id`, once the item exists in the user's library. */
  contentId: string | null;
  title: string;
  sourceUrl?: string;
  author?: string | null;
};

/** What the side panel is currently pointed at. */
export type PageInfo = { url: string; title: string; type: ContentSourceType | 'pdf-upload' | 'unsupported' };
