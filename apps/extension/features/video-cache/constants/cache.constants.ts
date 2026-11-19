import type { CacheConfig } from '../types/cache.types';

export const LEGACY_STORE_KEY = 'noetix.videoCache.v1';
export const CACHE_INDEX_KEY = 'noetix.videoCache.v2.index';
export const VIDEO_KEY_PREFIX = 'noetix.videoCache.v2.video.';

export const DEFAULT_CACHE_CONFIG: CacheConfig = {
  ttlMs: 30 * 24 * 60 * 60 * 1000,       // 30 days
  maxVideos: 100,                         // 100 total videos
  maxBytes: 5 * 1024 * 1024,              // 5MB global cache budget
  accessThrottleMs: 5 * 60 * 1000,        // 5 minutes throttle on lastAccessedAt writes
};
