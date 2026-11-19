import { chromeStorage } from '../../../infrastructure/storage/chrome-storage';
import { CACHE_INDEX_KEY, LEGACY_STORE_KEY } from '../constants/cache.constants';
import type { CachedVideoSnapshot, CacheConfig, VideoCacheIndex, VideoCacheIndexItem } from '../types/cache.types';
import { compositeCacheKey, parseCompositeKey, videoStorageKey } from '../utils/cache-key';
import { calculateJsonBytes } from '../utils/json-size';
import { CacheEvictionService } from './cache-eviction.service';
import type { CacheStorageService } from './cache-storage.service';

export class CacheMigrationService {
  constructor(
    private readonly storage: CacheStorageService,
    private readonly eviction: CacheEvictionService,
    private readonly config: CacheConfig,
  ) {}

  async migrateIfNeeded(): Promise<boolean> {
    try {
      const stored = await chromeStorage.get<Record<string, unknown>>([LEGACY_STORE_KEY, CACHE_INDEX_KEY]);
      const legacyCache = stored[LEGACY_STORE_KEY] as Record<string, CachedVideoSnapshot> | undefined;

      // If no legacy cache exists, nothing to migrate
      if (!legacyCache || typeof legacyCache !== 'object' || Object.keys(legacyCache).length === 0) {
        // If v1 key is present as empty object, clean it up safely
        if (legacyCache && Object.keys(legacyCache).length === 0) {
          await chromeStorage.remove(LEGACY_STORE_KEY);
        }
        return false;
      }

      // Existing v2 index or create new
      let index: VideoCacheIndex = (stored[CACHE_INDEX_KEY] as VideoCacheIndex) || {
        version: 2,
        items: {},
        totalBytes: 0,
        updatedAt: Date.now(),
      };

      const itemsToWrite: Record<string, CachedVideoSnapshot> = {};
      const newIndexItems: Record<string, VideoCacheIndexItem> = { ...index.items };

      for (const [legacyKey, snapshot] of Object.entries(legacyCache)) {
        if (!snapshot || typeof snapshot !== 'object' || !snapshot.videoId) continue;

        const parsedKey = parseCompositeKey(legacyKey);
        const userId = parsedKey?.userId || 'legacy-user';
        const videoId = snapshot.videoId;
        const compKey = compositeCacheKey(userId, videoId);
        const storKey = videoStorageKey(userId, videoId);

        // Preserve all snapshot fields
        const normalizedSnapshot: CachedVideoSnapshot = {
          videoId,
          contentId: snapshot.contentId ?? null,
          title: snapshot.title || 'Video',
          transcript: Array.isArray(snapshot.transcript) ? snapshot.transcript : [],
          transcriptLanguage: snapshot.transcriptLanguage ?? null,
          webpage: snapshot.webpage,
          summaries: snapshot.summaries && typeof snapshot.summaries === 'object' ? snapshot.summaries : {},
          notes: Array.isArray(snapshot.notes) ? snapshot.notes : [],
          highlights: Array.isArray(snapshot.highlights) ? snapshot.highlights : [],
          conversations: Array.isArray(snapshot.conversations) ? snapshot.conversations : [],
          chatHistories: snapshot.chatHistories && typeof snapshot.chatHistories === 'object' ? snapshot.chatHistories : {},
          suggestions: snapshot.suggestions && typeof snapshot.suggestions === 'object' ? snapshot.suggestions : {},
          updatedAt: typeof snapshot.updatedAt === 'number' ? snapshot.updatedAt : Date.now(),
          lastAccessedAt: typeof snapshot.lastAccessedAt === 'number' ? snapshot.lastAccessedAt : Date.now(),
        };

        const byteSize = calculateJsonBytes(normalizedSnapshot);
        itemsToWrite[storKey] = normalizedSnapshot;

        newIndexItems[compKey] = {
          key: compKey,
          userId,
          videoId,
          storageKey: storKey,
          updatedAt: normalizedSnapshot.updatedAt,
          lastAccessedAt: normalizedSnapshot.lastAccessedAt,
          byteSize,
          webpageUrl: normalizedSnapshot.webpage?.url,
          webpagePageId: normalizedSnapshot.webpage?.pageId,
        };
      }

      index = {
        version: 2,
        items: newIndexItems,
        totalBytes: Object.values(newIndexItems).reduce((sum, item) => sum + item.byteSize, 0),
        updatedAt: Date.now(),
      };

      // Run eviction policy in case migrated items exceed limits
      const evictionResult = this.eviction.evaluateEviction(index);
      for (const key of evictionResult.keysToEvict) {
        const item = index.items[key];
        if (item) {
          delete itemsToWrite[item.storageKey];
        }
      }
      index.items = evictionResult.survivingItems;
      index.totalBytes = evictionResult.newTotalBytes;

      // Write all migrated individual videos and the v2 index
      await chromeStorage.set({
        ...itemsToWrite,
        [CACHE_INDEX_KEY]: index,
      });

      // Verification: Ensure the index was written and can be read back
      const verifiedIndex = await this.storage.getIndex();
      if (!verifiedIndex || verifiedIndex.version !== 2) {
        throw new Error('Migration verification failed: v2 index was not written properly.');
      }

      // Safe deletion: only delete legacy v1 store after successful write & verification
      await chromeStorage.remove(LEGACY_STORE_KEY);
      return true;
    } catch (error) {
      console.error('[Noetix] Cache migration error:', error);
      // Never delete legacy data on failure!
      return false;
    }
  }
}
