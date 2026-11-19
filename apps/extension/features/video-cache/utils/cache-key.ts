import { VIDEO_KEY_PREFIX } from '../constants/cache.constants';

export function compositeCacheKey(userId: string, videoId: string): string {
  return `${encodeURIComponent(userId)}:${videoId}`;
}

export function videoStorageKey(userId: string, videoId: string): string {
  return `${VIDEO_KEY_PREFIX}${encodeURIComponent(userId)}.${videoId}`;
}

export function parseCompositeKey(key: string): { userId: string; videoId: string } | null {
  const colonIndex = key.indexOf(':');
  if (colonIndex === -1) return null;
  const rawUserId = key.slice(0, colonIndex);
  const videoId = key.slice(colonIndex + 1);
  try {
    return { userId: decodeURIComponent(rawUserId), videoId };
  } catch {
    return { userId: rawUserId, videoId };
  }
}
