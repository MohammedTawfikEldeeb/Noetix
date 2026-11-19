import type { CacheConfig, VideoCacheIndex, VideoCacheIndexItem } from '../types/cache.types';

export class CacheEvictionService {
  constructor(private readonly config: CacheConfig) {}

  /**
   * Evaluates the index against TTL and global budget limits (maxVideos and maxBytes).
   * Returns keys that must be evicted, and the updated total byte count.
   */
  evaluateEviction(
    index: VideoCacheIndex,
    now: number = Date.now(),
  ): {
    keysToEvict: string[];
    survivingItems: Record<string, VideoCacheIndexItem>;
    newTotalBytes: number;
  } {
    const keysToEvict: string[] = [];
    const items = { ...index.items };

    // 1. TTL Expiration
    for (const [key, item] of Object.entries(items)) {
      if (now - item.updatedAt > this.config.ttlMs) {
        keysToEvict.push(key);
        delete items[key];
      }
    }

    // 2. Budget enforcement (Global LRU across all users)
    const sortedEntries = Object.entries(items).sort((a, b) => a[1].lastAccessedAt - b[1].lastAccessedAt);
    let totalBytes = sortedEntries.reduce((sum, [, item]) => sum + item.byteSize, 0);

    while (
      sortedEntries.length > this.config.maxVideos ||
      totalBytes > this.config.maxBytes
    ) {
      const [oldestKey, oldestItem] = sortedEntries.shift()!;
      keysToEvict.push(oldestKey);
      delete items[oldestKey];
      totalBytes -= oldestItem.byteSize;
    }

    return {
      keysToEvict,
      survivingItems: items,
      newTotalBytes: Math.max(0, totalBytes),
    };
  }
}
