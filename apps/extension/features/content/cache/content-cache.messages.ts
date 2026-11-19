import type { ResourceKey } from '../types/content.types';
import type { ArtifactPatch, ContentCacheRead, UserDataPatch } from './content-cache.types';
import type { Highlight } from '../../highlights/types/highlight.types';

/**
 * Message contracts for the background content-cache coordinator.
 * Every request is answered with `RuntimeResponse<Result>`.
 */
export const CONTENT_CACHE_MESSAGES = {
  read: 'NOETIX_CACHE_READ_CONTENT',
  patchArtifacts: 'NOETIX_CACHE_PATCH_ARTIFACTS',
  patchUserData: 'NOETIX_CACHE_PATCH_USER_DATA',
  removeUser: 'NOETIX_CACHE_REMOVE_USER',
  adoptGuest: 'NOETIX_CACHE_ADOPT_GUEST',
  stats: 'NOETIX_CACHE_STATS',
} as const;

export type CacheReadPayload = { userId: string; resourceKey: ResourceKey };
export type CacheReadResult = ContentCacheRead;

export type CachePatchArtifactsPayload = { userId: string; resourceKey: ResourceKey; patches: ArtifactPatch[] };
export type CachePatchUserDataPayload = { userId: string; resourceKey: ResourceKey; patches: UserDataPatch[] };
export type CachePatchResult = { stored: boolean };

export type CacheRemoveUserPayload = { userId: string };

/** Sent by the page agent (content script), which only knows the page URL. */
export type PageHighlightsRequest = { type: 'NOETIX_GET_PAGE_HIGHLIGHTS'; url: string };
export type PageHighlightsResponse = { ok: boolean; highlights: Highlight[] };
