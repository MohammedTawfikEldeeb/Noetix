import { sendRuntimeMessage } from '../../../infrastructure/messaging/runtime-messaging';
import type { ResourceKey } from '../types/content.types';
import {
  CONTENT_CACHE_MESSAGES,
  type CachePatchArtifactsPayload,
  type CachePatchResult,
  type CachePatchUserDataPayload,
  type CacheReadPayload,
  type CacheReadResult,
  type CacheRemoveUserPayload,
} from './content-cache.messages';
import type { ArtifactPatch, UserDataPatch } from './content-cache.types';

/**
 * UI-side access to the shared content cache. Every call is a message to the
 * background coordinator; nothing here touches `chrome.storage` directly.
 */

export function readContentCache(userId: string, resourceKey: ResourceKey): Promise<CacheReadResult> {
  return sendRuntimeMessage<CacheReadResult>({
    type: CONTENT_CACHE_MESSAGES.read,
    payload: { userId, resourceKey } satisfies CacheReadPayload,
  });
}

/** Applies artifact patches atomically in the background (no client-side read-modify-write). */
export function patchContentArtifacts(userId: string, resourceKey: ResourceKey, patches: ArtifactPatch[]): Promise<CachePatchResult> {
  return sendRuntimeMessage<CachePatchResult>({
    type: CONTENT_CACHE_MESSAGES.patchArtifacts,
    payload: { userId, resourceKey, patches } satisfies CachePatchArtifactsPayload,
  });
}

/** Updates the local mirror of backend-owned data. Call only after the backend write succeeded. */
export function patchContentUserData(userId: string, resourceKey: ResourceKey, patches: UserDataPatch[]): Promise<CachePatchResult> {
  return sendRuntimeMessage<CachePatchResult>({
    type: CONTENT_CACHE_MESSAGES.patchUserData,
    payload: { userId, resourceKey, patches } satisfies CachePatchUserDataPayload,
  });
}

/** Moves content cached while signed out into the account. Idempotent; a no-op without guest entries. */
export function adoptGuestContentCache(userId: string): Promise<{ adopted: number }> {
  return sendRuntimeMessage<{ adopted: number }>({
    type: CONTENT_CACHE_MESSAGES.adoptGuest,
    payload: { userId } satisfies CacheRemoveUserPayload,
  });
}

export function removeUserContentCache(userId: string): Promise<{ removed: number }> {
  return sendRuntimeMessage<{ removed: number }>({
    type: CONTENT_CACHE_MESSAGES.removeUser,
    payload: { userId } satisfies CacheRemoveUserPayload,
  });
}

/**
 * Cache writes are a performance optimization: a failure must not break the
 * user's flow, but it is logged rather than silently dropped.
 */
export function cacheInBackground(write: Promise<unknown>, label: string): void {
  void write.catch((error: unknown) => {
    console.warn(`[Noetix] Cache update skipped (${label}):`, error instanceof Error ? error.message : error);
  });
}
