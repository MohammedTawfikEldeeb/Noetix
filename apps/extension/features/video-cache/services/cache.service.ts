import { DEFAULT_CACHE_CONFIG } from '../constants/cache.constants';
import type {
  CachedVideoReadResult,
  CachedVideoSnapshot,
  CacheConfig,
  VideoCacheIndex,
  VideoCacheIndexItem,
} from '../types/cache.types';
import type { CacheMessageRequest, CacheResponse } from '../types/cache-message.types';
import { compositeCacheKey, videoStorageKey } from '../utils/cache-key';
import { calculateJsonBytes } from '../utils/json-size';
import { CacheEvictionService } from './cache-eviction.service';
import { CacheMigrationService } from './cache-migration.service';
import { CacheStorageService } from './cache-storage.service';

export class BackgroundCacheService {
  private queue: Promise<unknown> = Promise.resolve();
  private migrationDone = false;
  private readonly storage: CacheStorageService;
  private readonly eviction: CacheEvictionService;
  private readonly migration: CacheMigrationService;
  private readonly config: CacheConfig;

  constructor(
    config: Partial<CacheConfig> = {},
    storageService?: CacheStorageService,
  ) {
    this.config = { ...DEFAULT_CACHE_CONFIG, ...config };
    this.storage = storageService ?? new CacheStorageService();
    this.eviction = new CacheEvictionService(this.config);
    this.migration = new CacheMigrationService(this.storage, this.eviction, this.config);
  }

  /**
   * Serializes all cache operations through a promise chain within this background worker instance.
   */
  private async serialized<T>(work: () => Promise<T>): Promise<T> {
    const current = this.queue.then(async () => {
      if (!this.migrationDone) {
        await this.migration.migrateIfNeeded();
        this.migrationDone = true;
      }
      return work();
    });
    this.queue = current.then(() => undefined, () => undefined);
    return current;
  }

  private async getOrCreateIndex(): Promise<VideoCacheIndex> {
    const existing = await this.storage.getIndex();
    if (existing) return existing;
    return {
      version: 2,
      items: {},
      totalBytes: 0,
      updatedAt: Date.now(),
    };
  }

  /**
   * Reads a cached video. Employs throttled access tracking to avoid writing to storage on every read.
   */
  async read(userId: string, videoId: string): Promise<CachedVideoReadResult | null> {
    return this.serialized(async () => {
      const index = await this.getOrCreateIndex();
      const compKey = compositeCacheKey(userId, videoId);
      const indexItem = index.items[compKey];

      if (!indexItem) {
        return null;
      }

      const snapshot = await this.storage.getVideo(userId, videoId);
      if (!snapshot) {
        // Index had reference but video data missing - clean up dangling index entry
        delete index.items[compKey];
        index.totalBytes = Math.max(0, index.totalBytes - indexItem.byteSize);
        await this.storage.saveIndex(index);
        return null;
      }

      const now = Date.now();
      const needsAccessUpdate = now - indexItem.lastAccessedAt >= this.config.accessThrottleMs;

      let resultSnapshot = snapshot;
      if (needsAccessUpdate) {
        resultSnapshot = { ...snapshot, lastAccessedAt: now };
        indexItem.lastAccessedAt = now;
        index.updatedAt = now;

        // Persist both updated snapshot and updated index only when throttle interval elapsed
        await Promise.all([
          this.storage.saveVideo(userId, resultSnapshot),
          this.storage.saveIndex(index),
        ]);
      }

      const isStale = now - snapshot.updatedAt > this.config.ttlMs;
      return {
        snapshot: resultSnapshot,
        stale: isStale,
      };
    });
  }

  /**
   * Writes a cached video snapshot.
   * Runs TTL expiration and global LRU eviction to enforce cache budget.
   */
  async write(userId: string, snapshot: CachedVideoSnapshot): Promise<void> {
    return this.serialized(async () => {
      const now = Date.now();
      const videoId = snapshot.videoId;
      const compKey = compositeCacheKey(userId, videoId);
      const storKey = videoStorageKey(userId, videoId);

      const normalized: CachedVideoSnapshot = {
        ...snapshot,
        updatedAt: now,
        lastAccessedAt: now,
      };

      const byteSize = calculateJsonBytes(normalized);
      const index = await this.getOrCreateIndex();

      const existingItem = index.items[compKey];
      const previousByteSize = existingItem?.byteSize ?? 0;

      const newItem: VideoCacheIndexItem = {
        key: compKey,
        userId,
        videoId,
        storageKey: storKey,
        updatedAt: now,
        lastAccessedAt: now,
        byteSize,
        webpageUrl: normalized.webpage?.url,
        webpagePageId: normalized.webpage?.pageId,
      };

      index.items[compKey] = newItem;
      index.totalBytes = Math.max(0, index.totalBytes - previousByteSize + byteSize);
      index.updatedAt = now;

      // Evaluate eviction under global limits (TTL + maxVideos + maxBytes)
      const evictionResult = this.eviction.evaluateEviction(index, now);
      const storageKeysToRemove: string[] = [];

      for (const evictedKey of evictionResult.keysToEvict) {
        if (evictedKey === compKey) continue; // Don't evict the one we just wrote unless it exceeds maxBytes alone
        const item = index.items[evictedKey];
        if (item) {
          storageKeysToRemove.push(item.storageKey);
        }
      }

      index.items = evictionResult.survivingItems;
      index.totalBytes = evictionResult.newTotalBytes;

      // Remove evicted items from storage
      if (storageKeysToRemove.length > 0) {
        await this.storage.removeVideos(storageKeysToRemove);
      }

      // Write video and index
      await Promise.all([
        this.storage.saveVideo(userId, normalized),
        this.storage.saveIndex(index),
      ]);
    });
  }

  /**
   * Removes all cached data for a user, while preserving other users' cached videos.
   */
  async removeUser(userId: string): Promise<void> {
    return this.serialized(async () => {
      const index = await this.getOrCreateIndex();
      const keysToRemove: string[] = [];
      const storageKeysToRemove: string[] = [];
      let bytesFreed = 0;

      for (const [key, item] of Object.entries(index.items)) {
        if (item.userId === userId) {
          keysToRemove.push(key);
          storageKeysToRemove.push(item.storageKey);
          bytesFreed += item.byteSize;
          delete index.items[key];
        }
      }

      index.totalBytes = Math.max(0, index.totalBytes - bytesFreed);
      index.updatedAt = Date.now();

      await Promise.all([
        this.storage.removeUserData(userId, storageKeysToRemove),
        this.storage.saveIndex(index),
      ]);
    });
  }

  /**
   * Finds highlights for a URL across cached web pages.
   */
  async findHighlightsForUrl(
    rawUrl: string,
    canonicalUrlFn: (url: string) => string,
    sha256Fn: (val: string) => Promise<string>,
  ): Promise<unknown[]> {
    return this.serialized(async () => {
      try {
        const normalized = canonicalUrlFn(rawUrl);
        const pageId = await sha256Fn(normalized);
        const index = await this.getOrCreateIndex();

        for (const item of Object.values(index.items)) {
          const matchByPageId = item.webpagePageId === pageId || item.videoId === pageId;
          const matchByUrl = item.webpageUrl && canonicalUrlFn(item.webpageUrl) === normalized;

          if (matchByPageId || matchByUrl) {
            const snapshot = await this.storage.getVideo(item.userId, item.videoId);
            if (snapshot && Array.isArray(snapshot.highlights) && snapshot.highlights.length > 0) {
              return snapshot.highlights;
            }
          }
        }
        return [];
      } catch {
        return [];
      }
    });
  }

  /**
   * Handles incoming runtime messages for the cache.
   * Returns a response or null if not a cache message.
   */
  async handleMessage(message: unknown): Promise<CacheResponse | null> {
    if (!message || typeof message !== 'object' || !('type' in message)) {
      return null;
    }

    const request = message as CacheMessageRequest;
    switch (request.type) {
      case 'NOETIX_CACHE_READ': {
        const { userId, videoId } = request.payload || {};
        if (typeof userId !== 'string' || typeof videoId !== 'string') {
          return { ok: false, error: 'Invalid cache read payload.' };
        }
        try {
          const data = await this.read(userId, videoId);
          return { ok: true, data };
        } catch (error) {
          return { ok: false, error: error instanceof Error ? error.message : String(error) };
        }
      }

      case 'NOETIX_CACHE_WRITE': {
        const { userId, snapshot } = request.payload || {};
        if (typeof userId !== 'string' || !snapshot || typeof snapshot !== 'object' || typeof snapshot.videoId !== 'string') {
          return { ok: false, error: 'Invalid cache write payload.' };
        }
        try {
          await this.write(userId, snapshot);
          return { ok: true };
        } catch (error) {
          return { ok: false, error: error instanceof Error ? error.message : String(error) };
        }
      }

      case 'NOETIX_CACHE_REMOVE_USER': {
        const { userId } = request.payload || {};
        if (typeof userId !== 'string') {
          return { ok: false, error: 'Invalid cache remove user payload.' };
        }
        try {
          await this.removeUser(userId);
          return { ok: true };
        } catch (error) {
          return { ok: false, error: error instanceof Error ? error.message : String(error) };
        }
      }

      default:
        return null;
    }
  }
}
