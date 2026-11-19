import type { CacheStoreConfig } from '../../../infrastructure/storage/cache/cache.types';

const DAY = 24 * 60 * 60 * 1000;

export const CONTENT_CACHE_INDEX_KEY = 'noetix.contentCache.v3.index';
export const CONTENT_CACHE_KEY_PREFIX = 'noetix.contentCache.v3.';
/**
 * Cache owner for content processed while signed out. These entries live only
 * on this device and are moved into the account at sign-in (`adoptGuest`).
 * Cannot collide with a Supabase user id (a UUID).
 */
export const GUEST_CACHE_USER_ID = 'guest';

export const CONTENT_CACHE_MIGRATION_LOCK_KEY = 'noetix.contentCache.migrationLock';

/** Legacy formats migrated into v3 on first use. */
export const LEGACY_V1_KEY = 'noetix.videoCache.v1';
export const LEGACY_V2_INDEX_KEY = 'noetix.videoCache.v2.index';
export const LEGACY_V2_PREFIX = 'noetix.videoCache.v2.video.';

/** Per-user UI keys removed on sign-out together with the user's cache. */
export const USER_SCOPED_KEY_PREFIXES = ['noetixChatQuestionSuggestions.v6.', 'noetixAskedChatQuestions.v2.'] as const;

/**
 * Budgets are extension-wide (all users combined). Together they stay well
 * under Chrome's 10 MB `storage.local` quota, leaving room for the auth
 * session, preferences and guest data, which are never evicted.
 */
export const DEFAULT_CONTENT_CACHE_CONFIG: CacheStoreConfig = {
  indexKey: CONTENT_CACHE_INDEX_KEY,
  keyPrefix: CONTENT_CACHE_KEY_PREFIX,
  accessThrottleMs: 5 * 60 * 1000,
  policies: {
    artifacts: { ttlMs: 30 * DAY, staleAfterMs: 7 * DAY, maxEntries: 150, maxBytes: 5 * 1024 * 1024 },
    // Mirrors are always revalidated against the backend (staleAfterMs 0).
    userData: { ttlMs: 60 * DAY, staleAfterMs: 0, maxEntries: 300, maxBytes: 1.5 * 1024 * 1024 },
  },
};
