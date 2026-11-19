import { CHROME_LOCAL_QUOTA_BYTES, isQuotaError, StorageError, type KeyValueStorage } from '../chrome-storage';
import { INDEX_ENTRY_OVERHEAD_BYTES, selectEvictions, selectQuotaRelief } from './cache-policy';
import type {
  CacheIndex,
  CacheIndexEntry,
  CacheKind,
  CacheReadResult,
  CacheStoreConfig,
  CacheWriteResult,
} from './cache.types';
import { jsonByteSize } from './json-size';

const CACHE_KINDS: readonly CacheKind[] = ['artifacts', 'userData'];

function emptyIndex(now: number): CacheIndex {
  return { version: 3, entries: {}, updatedAt: now };
}

function isIndexEntry(value: unknown): value is CacheIndexEntry {
  if (!value || typeof value !== 'object') return false;
  const entry = value as Record<string, unknown>;
  return (entry.kind === 'artifacts' || entry.kind === 'userData')
    && typeof entry.userId === 'string'
    && typeof entry.resourceKey === 'string'
    && typeof entry.storageKey === 'string'
    && typeof entry.byteSize === 'number'
    && typeof entry.updatedAt === 'number'
    && typeof entry.lastAccessedAt === 'number';
}

/**
 * Index-backed, per-entry cache on top of a key/value storage area.
 *
 * Each entry lives under its own storage key, so reading or writing one
 * resource never loads or rewrites unrelated ones. A small index holds the
 * metadata needed for lookup, TTL and LRU eviction.
 *
 * This class is NOT safe for concurrent use: it must be driven by a single
 * writer that serializes calls (the background cache coordinator).
 */
export class CacheStore {
  constructor(
    private readonly storage: KeyValueStorage,
    readonly config: CacheStoreConfig,
    private readonly now: () => number = Date.now,
  ) {}

  entryKey(kind: CacheKind, userId: string, resourceKey: string): string {
    return `${kind}|${encodeURIComponent(userId)}|${encodeURIComponent(resourceKey)}`;
  }

  storageKey(kind: CacheKind, userId: string, resourceKey: string): string {
    return `${this.config.keyPrefix}${kind}.${encodeURIComponent(userId)}.${encodeURIComponent(resourceKey)}`;
  }

  async readIndex(): Promise<CacheIndex> {
    const stored = await this.storage.get<Record<string, unknown>>(this.config.indexKey);
    const raw = stored[this.config.indexKey] as Partial<CacheIndex> | undefined;
    if (!raw || raw.version !== 3 || !raw.entries || typeof raw.entries !== 'object') {
      return emptyIndex(this.now());
    }
    const entries: Record<string, CacheIndexEntry> = {};
    for (const [key, entry] of Object.entries(raw.entries)) {
      if (isIndexEntry(entry)) entries[key] = entry;
    }
    return { version: 3, entries, updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : this.now() };
  }

  private async writeIndex(index: CacheIndex): Promise<void> {
    index.updatedAt = this.now();
    await this.storage.set({ [this.config.indexKey]: index });
  }

  async get<T>(kind: CacheKind, userId: string, resourceKey: string): Promise<CacheReadResult<T> | null> {
    const index = await this.readIndex();
    const key = this.entryKey(kind, userId, resourceKey);
    const entry = index.entries[key];
    if (!entry) return null;

    const now = this.now();
    const policy = this.config.policies[kind];
    if (policy.ttlMs !== null && now - entry.updatedAt > policy.ttlMs) return null;

    const stored = await this.storage.get<Record<string, unknown>>(entry.storageKey);
    if (!(entry.storageKey in stored)) {
      // Dangling index record (e.g. the worker stopped mid-eviction): repair it.
      delete index.entries[key];
      await this.writeIndex(index);
      return null;
    }

    // Throttled LRU tracking: only the small index is rewritten, and at most
    // once per `accessThrottleMs` for a given entry.
    if (now - entry.lastAccessedAt >= this.config.accessThrottleMs) {
      entry.lastAccessedAt = now;
      await this.writeIndex(index);
    }

    return {
      value: stored[entry.storageKey] as T,
      stale: now - entry.updatedAt > policy.staleAfterMs,
      updatedAt: entry.updatedAt,
    };
  }

  /** Reads an entry's value without touching access metadata. */
  async peek<T>(entry: CacheIndexEntry): Promise<T | null> {
    const stored = await this.storage.get<Record<string, unknown>>(entry.storageKey);
    return entry.storageKey in stored ? (stored[entry.storageKey] as T) : null;
  }

  /**
   * Stores an entry, then enforces TTL and the global LRU budget for its kind.
   * `timestamps` lets a migration preserve an entry's original age.
   */
  async put<T>(
    kind: CacheKind,
    userId: string,
    resourceKey: string,
    value: T,
    timestamps: { updatedAt?: number; lastAccessedAt?: number } = {},
  ): Promise<CacheWriteResult> {
    const now = this.now();
    const policy = this.config.policies[kind];
    const key = this.entryKey(kind, userId, resourceKey);
    const storageKey = this.storageKey(kind, userId, resourceKey);
    const byteSize = jsonByteSize(value) + storageKey.length + INDEX_ENTRY_OVERHEAD_BYTES;
    const index = await this.readIndex();

    if (byteSize > policy.maxBytes) {
      // Never keep an outdated copy of something we can no longer cache.
      if (index.entries[key]) await this.removeKeys(index, [key]);
      return { stored: false, reason: 'too_large' };
    }

    index.entries[key] = {
      kind, userId, resourceKey, storageKey, byteSize,
      updatedAt: timestamps.updatedAt ?? now,
      lastAccessedAt: timestamps.lastAccessedAt ?? timestamps.updatedAt ?? now,
    };
    const evicted = selectEvictions(index.entries, kind, policy, now, key);
    const evictedStorageKeys = this.detach(index, evicted);

    try {
      // Entry and index are written in one call so they cannot diverge.
      await this.storage.set({ [storageKey]: value, [this.config.indexKey]: { ...index, updatedAt: now } });
    } catch (error) {
      if (!isQuotaError(error)) throw error;
      const relief = this.selectRelief(index, key);
      if (!relief.length) throw error;
      evictedStorageKeys.push(...this.detach(index, relief));
      await this.storage.remove(evictedStorageKeys.splice(0));
      try {
        await this.storage.set({ [storageKey]: value, [this.config.indexKey]: { ...index, updatedAt: now } });
      } catch (retryError) {
        delete index.entries[key];
        await this.writeIndex(index);
        throw new StorageError('Cache write failed: storage quota exceeded after eviction.', {
          cause: retryError,
          quotaExceeded: true,
        });
      }
      return { stored: true, evicted: evicted.length + relief.length };
    }

    if (evictedStorageKeys.length) await this.storage.remove(evictedStorageKeys);
    return { stored: true, evicted: evicted.length };
  }

  async remove(kind: CacheKind, userId: string, resourceKey: string): Promise<void> {
    const index = await this.readIndex();
    const key = this.entryKey(kind, userId, resourceKey);
    if (index.entries[key]) await this.removeKeys(index, [key]);
  }

  async removeWhere(predicate: (entry: CacheIndexEntry) => boolean): Promise<number> {
    const index = await this.readIndex();
    const keys = Object.entries(index.entries).filter(([, entry]) => predicate(entry)).map(([key]) => key);
    if (keys.length) await this.removeKeys(index, keys);
    return keys.length;
  }

  async entries(): Promise<CacheIndexEntry[]> {
    return Object.values((await this.readIndex()).entries);
  }

  /**
   * Deletes storage keys under this cache's prefix that the index does not
   * reference (left behind by an interrupted write or older versions' bugs).
   * Reads all of storage, so call it from install/update maintenance only.
   */
  async sweepOrphans(): Promise<number> {
    const index = await this.readIndex();
    const referenced = new Set(Object.values(index.entries).map((entry) => entry.storageKey));
    const all = await this.storage.get<Record<string, unknown>>(null);
    const orphans = Object.keys(all).filter((key) =>
      key.startsWith(this.config.keyPrefix) && key !== this.config.indexKey && !referenced.has(key));
    if (orphans.length) await this.storage.remove(orphans);
    return orphans.length;
  }

  async stats(): Promise<{ entries: number; bytesByKind: Record<CacheKind, number>; bytesInUse: number | null; quotaBytes: number }> {
    const index = await this.readIndex();
    const bytesByKind: Record<CacheKind, number> = { artifacts: 0, userData: 0 };
    for (const entry of Object.values(index.entries)) bytesByKind[entry.kind] += entry.byteSize;
    return {
      entries: Object.keys(index.entries).length,
      bytesByKind,
      bytesInUse: await this.storage.getBytesInUse(null),
      quotaBytes: CHROME_LOCAL_QUOTA_BYTES,
    };
  }

  /** Removes entries from the index (in place) and returns their storage keys. */
  private detach(index: CacheIndex, keys: string[]): string[] {
    const storageKeys: string[] = [];
    for (const key of keys) {
      const entry = index.entries[key];
      if (!entry) continue;
      storageKeys.push(entry.storageKey);
      delete index.entries[key];
    }
    return storageKeys;
  }

  private async removeKeys(index: CacheIndex, keys: string[]): Promise<void> {
    const storageKeys = this.detach(index, keys);
    // Index first: if the worker stops in between, only orphans remain,
    // which `sweepOrphans` cleans up; the index never points at missing data.
    await this.writeIndex(index);
    if (storageKeys.length) await this.storage.remove(storageKeys);
  }

  /** Space to free after a quota error: oldest artifacts first, then mirrors. */
  private selectRelief(index: CacheIndex, protectedKey: string): string[] {
    for (const kind of CACHE_KINDS) {
      const keys = selectQuotaRelief(index.entries, kind, 0.25, protectedKey);
      if (keys.length && keys.some((key) => index.entries[key])) return keys;
    }
    return [];
  }
}
