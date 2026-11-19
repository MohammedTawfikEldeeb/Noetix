import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BackgroundCacheService,
  CACHE_INDEX_KEY,
  CacheClientError,
  CacheEvictionService,
  CacheMigrationService,
  CacheStorageService,
  DEFAULT_CACHE_CONFIG,
  LEGACY_STORE_KEY,
  readCachedVideo,
  removeCachedUser,
  videoStorageKey,
  writeCachedVideo,
  type CachedVideoSnapshot,
  type VideoCacheIndex,
} from '../features/video-cache';
import { StorageError } from '../infrastructure/storage/chrome-storage';

class MockChromeStorage {
  private data: Record<string, unknown> = {};
  public shouldFailSet = false;
  public failureError = new Error('QUOTA_BYTES_PER_ITEM quota exceeded');

  reset() {
    this.data = {};
    this.shouldFailSet = false;
  }

  dump(): Record<string, unknown> {
    return JSON.parse(JSON.stringify(this.data));
  }

  load(initial: Record<string, unknown>) {
    this.data = JSON.parse(JSON.stringify(initial));
  }

  async get<T = Record<string, unknown>>(keys?: unknown): Promise<T> {
    if (keys === null || keys === undefined) {
      return JSON.parse(JSON.stringify(this.data)) as T;
    }
    if (typeof keys === 'string') {
      const result: Record<string, unknown> = {};
      if (keys in this.data) {
        result[keys] = JSON.parse(JSON.stringify(this.data[keys]));
      }
      return result as T;
    }
    if (Array.isArray(keys)) {
      const result: Record<string, unknown> = {};
      for (const k of keys) {
        if (typeof k === 'string' && k in this.data) {
          result[k] = JSON.parse(JSON.stringify(this.data[k]));
        }
      }
      return result as T;
    }
    if (typeof keys === 'object') {
      const result: Record<string, unknown> = { ...(keys as Record<string, unknown>) };
      for (const k of Object.keys(keys as Record<string, unknown>)) {
        if (k in this.data) {
          result[k] = JSON.parse(JSON.stringify(this.data[k]));
        }
      }
      return result as T;
    }
    return {} as T;
  }

  async set(items: Record<string, unknown>): Promise<void> {
    if (this.shouldFailSet) {
      throw this.failureError;
    }
    for (const [k, v] of Object.entries(items)) {
      this.data[k] = JSON.parse(JSON.stringify(v));
    }
  }

  async remove(keys: string | string[]): Promise<void> {
    const list = Array.isArray(keys) ? keys : [keys];
    for (const k of list) {
      delete this.data[k];
    }
  }

  async getBytesInUse(keys?: string | string[] | null): Promise<number> {
    if (keys === null || keys === undefined) {
      return new TextEncoder().encode(JSON.stringify(this.data)).length;
    }
    const list = Array.isArray(keys) ? keys : [keys];
    let total = 0;
    for (const k of list) {
      if (k in this.data) {
        total += new TextEncoder().encode(JSON.stringify(this.data[k])).length;
      }
    }
    return total;
  }
}

const mockStorage = new MockChromeStorage();

function setupGlobalChrome(backgroundService?: BackgroundCacheService) {
  (globalThis as unknown as { chrome: unknown }).chrome = {
    storage: {
      local: {
        get: vi.fn((keys) => mockStorage.get(keys)),
        set: vi.fn((items) => mockStorage.set(items)),
        remove: vi.fn((keys) => mockStorage.remove(keys)),
        getBytesInUse: vi.fn((keys) => mockStorage.getBytesInUse(keys)),
        setAccessLevel: vi.fn(async () => undefined),
      },
    },
    runtime: {
      lastError: undefined,
      sendMessage: vi.fn((message, callback) => {
        if (backgroundService) {
          void backgroundService.handleMessage(message).then((response) => {
            if (callback) callback(response);
          });
        } else if (callback) {
          callback({ ok: true });
        }
      }),
    },
  };
}

function createSampleSnapshot(videoId: string, title = `Video ${videoId}`): CachedVideoSnapshot {
  return {
    videoId,
    contentId: `content-${videoId}`,
    title,
    transcript: [{ text: `Transcript for ${videoId}`, start_seconds: 0, duration_seconds: 10 }],
    transcriptLanguage: 'en',
    summaries: { 'detailed:en': { text: `Summary of ${videoId}`, savedAt: Date.now() } },
    notes: [{ id: `note-${videoId}`, body: 'Note text', start_seconds: 5 }],
    highlights: [],
    conversations: [{ id: `conv-${videoId}`, title: 'Conversation' }],
    chatHistories: { [`conv-${videoId}`]: [{ role: 'user', body: 'Hi' }, { role: 'assistant', body: 'Hello' }] },
    suggestions: {},
    updatedAt: Date.now(),
    lastAccessedAt: Date.now(),
  };
}

describe('Video Cache System', () => {
  beforeEach(() => {
    mockStorage.reset();
    vi.restoreAllMocks();
    setupGlobalChrome();
  });

  describe('Storage CRUD operations', () => {
    it('writes a new video and reads it back', async () => {
      const service = new BackgroundCacheService();
      setupGlobalChrome(service);

      const snapshot = createSampleSnapshot('vid-1');
      await service.write('user-1', snapshot);

      const readResult = await service.read('user-1', 'vid-1');
      expect(readResult).not.toBeNull();
      expect(readResult?.snapshot.videoId).toBe('vid-1');
      expect(readResult?.snapshot.title).toBe('Video vid-1');
      expect(readResult?.stale).toBe(false);

      // Verify individual storage key was written
      const storageKey = videoStorageKey('user-1', 'vid-1');
      const dump = mockStorage.dump();
      expect(dump[storageKey]).toBeDefined();

      // Verify index contains entry
      const index = dump[CACHE_INDEX_KEY] as VideoCacheIndex;
      expect(index).toBeDefined();
      expect(index.items['user-1:vid-1']).toBeDefined();
      expect(index.totalBytes).toBeGreaterThan(0);
    });

    it('returns null when reading a nonexistent video', async () => {
      const service = new BackgroundCacheService();
      setupGlobalChrome(service);

      const result = await service.read('user-1', 'does-not-exist');
      expect(result).toBeNull();
    });

    it('updates an existing video without modifying unrelated snapshots', async () => {
      const service = new BackgroundCacheService();
      setupGlobalChrome(service);

      const vid1 = createSampleSnapshot('vid-1', 'Original Title 1');
      const vid2 = createSampleSnapshot('vid-2', 'Original Title 2');
      await service.write('user-1', vid1);
      await service.write('user-1', vid2);

      // Update vid-1
      const updatedVid1 = { ...vid1, title: 'Updated Title 1' };
      await service.write('user-1', updatedVid1);

      const read1 = await service.read('user-1', 'vid-1');
      const read2 = await service.read('user-1', 'vid-2');

      expect(read1?.snapshot.title).toBe('Updated Title 1');
      expect(read2?.snapshot.title).toBe('Original Title 2');
    });

    it('removes a user cache and preserves other users caches', async () => {
      const service = new BackgroundCacheService();
      setupGlobalChrome(service);

      await service.write('user-alice', createSampleSnapshot('vid-alice'));
      await service.write('user-bob', createSampleSnapshot('vid-bob'));

      // Also set suggestions and asked questions keys for Alice
      await mockStorage.set({
        'noetixChatQuestionSuggestions.v6.user-alice.some-hash': [{ question: 'Q' }],
        'noetixAskedChatQuestions.v2.user-alice.some-hash': ['Q'],
        'noetixChatQuestionSuggestions.v6.user-bob.some-hash': [{ question: 'Q2' }],
      });

      await service.removeUser('user-alice');

      // Alice's video should be gone
      const aliceRead = await service.read('user-alice', 'vid-alice');
      expect(aliceRead).toBeNull();

      // Bob's video should still be present
      const bobRead = await service.read('user-bob', 'vid-bob');
      expect(bobRead).not.toBeNull();
      expect(bobRead?.snapshot.videoId).toBe('vid-bob');

      // Alice's suggestion keys should be cleaned up
      const dump = mockStorage.dump();
      expect(dump['noetixChatQuestionSuggestions.v6.user-alice.some-hash']).toBeUndefined();
      expect(dump['noetixAskedChatQuestions.v2.user-alice.some-hash']).toBeUndefined();
      // Bob's suggestion key preserved
      expect(dump['noetixChatQuestionSuggestions.v6.user-bob.some-hash']).toBeDefined();
    });
  });

  describe('Cache Policies', () => {
    it('throttles lastAccessedAt storage writes when reading within throttle interval', async () => {
      const service = new BackgroundCacheService({ accessThrottleMs: 60_000 });
      setupGlobalChrome(service);

      const snapshot = createSampleSnapshot('vid-throttle');
      await service.write('user-1', snapshot);

      const setSpy = vi.spyOn(chrome.storage.local, 'set');
      setSpy.mockClear();

      // First read right away (within 60s throttle)
      const read1 = await service.read('user-1', 'vid-throttle');
      expect(read1).not.toBeNull();
      // Since it was read immediately, no storage write should occur!
      expect(setSpy).not.toHaveBeenCalled();

      // Now simulate passage of 61 seconds
      const futureNow = Date.now() + 61_000;
      vi.spyOn(Date, 'now').mockReturnValue(futureNow);

      const read2 = await service.read('user-1', 'vid-throttle');
      expect(read2).not.toBeNull();
      // Storage write should occur because throttle interval elapsed
      expect(setSpy).toHaveBeenCalled();
      expect(read2?.snapshot.lastAccessedAt).toBe(futureNow);
    });

    it('marks snapshot as stale when updatedAt exceeds ttlMs', async () => {
      const ttlMs = 10_000;
      const service = new BackgroundCacheService({ ttlMs });
      setupGlobalChrome(service);

      const snapshot = createSampleSnapshot('vid-ttl');
      await service.write('user-1', snapshot);

      const initialRead = await service.read('user-1', 'vid-ttl');
      expect(initialRead?.stale).toBe(false);

      // Advance time beyond TTL
      vi.spyOn(Date, 'now').mockReturnValue(Date.now() + ttlMs + 5_000);

      const staleRead = await service.read('user-1', 'vid-ttl');
      expect(staleRead?.stale).toBe(true);
    });

    it('enforces maxVideos limit by evicting least recently accessed entries across all users', async () => {
      const service = new BackgroundCacheService({ maxVideos: 2 });
      setupGlobalChrome(service);

      // Write video 1 at t=1000
      vi.spyOn(Date, 'now').mockReturnValue(1000);
      await service.write('user-1', createSampleSnapshot('vid-1'));

      // Write video 2 at t=2000
      vi.spyOn(Date, 'now').mockReturnValue(2000);
      await service.write('user-2', createSampleSnapshot('vid-2'));

      // Both should be in cache
      expect(await service.read('user-1', 'vid-1')).not.toBeNull();
      expect(await service.read('user-2', 'vid-2')).not.toBeNull();

      // Write video 3 at t=3000 (exceeds maxVideos: 2)
      vi.spyOn(Date, 'now').mockReturnValue(3000);
      await service.write('user-1', createSampleSnapshot('vid-3'));

      // vid-1 was oldest accessed (t=1000), should be evicted!
      expect(await service.read('user-1', 'vid-1')).toBeNull();
      expect(await service.read('user-2', 'vid-2')).not.toBeNull();
      expect(await service.read('user-1', 'vid-3')).not.toBeNull();

      // Verify storage key for vid-1 was deleted from chrome storage
      const dump = mockStorage.dump();
      expect(dump[videoStorageKey('user-1', 'vid-1')]).toBeUndefined();
    });

    it('enforces global byte limit (maxBytes) across all cached videos', async () => {
      // Set small byte limit: 1200 bytes
      const service = new BackgroundCacheService({ maxBytes: 1200, maxVideos: 10 });
      setupGlobalChrome(service);

      vi.spyOn(Date, 'now').mockReturnValue(1000);
      await service.write('user-1', createSampleSnapshot('v1'));

      vi.spyOn(Date, 'now').mockReturnValue(2000);
      await service.write('user-2', createSampleSnapshot('v2'));

      vi.spyOn(Date, 'now').mockReturnValue(3000);
      await service.write('user-3', createSampleSnapshot('v3'));

      // v1 was oldest and should be evicted to stay under byte budget
      const read1 = await service.read('user-1', 'v1');
      const read3 = await service.read('user-3', 'v3');

      expect(read1).toBeNull();
      expect(read3).not.toBeNull();
    });

    it('gracefully throws and handles storage quota exceeded errors without corrupting state', async () => {
      const service = new BackgroundCacheService();
      setupGlobalChrome(service);

      mockStorage.shouldFailSet = true;
      await expect(service.write('user-1', createSampleSnapshot('v-fail'))).rejects.toThrow(StorageError);

      mockStorage.shouldFailSet = false;
      // Subsequent write succeeds
      await expect(service.write('user-1', createSampleSnapshot('v-recover'))).resolves.not.toThrow();
      const readRecover = await service.read('user-1', 'v-recover');
      expect(readRecover?.snapshot.videoId).toBe('v-recover');
    });
  });

  describe('Concurrency & Multiple Context Messaging', () => {
    it('processes multiple simultaneous writes without lost updates', async () => {
      const service = new BackgroundCacheService();
      setupGlobalChrome(service);

      // Submit 5 concurrent writes simultaneously
      const writes = Array.from({ length: 5 }, (_, i) =>
        service.write('user-concurrent', createSampleSnapshot(`vid-${i}`, `Title ${i}`)),
      );

      await Promise.all(writes);

      // Verify all 5 were written and none were lost
      for (let i = 0; i < 5; i++) {
        const read = await service.read('user-concurrent', `vid-${i}`);
        expect(read).not.toBeNull();
        expect(read?.snapshot.title).toBe(`Title ${i}`);
      }
    });

    it('handles a read submitted while a write is running', async () => {
      const service = new BackgroundCacheService();
      setupGlobalChrome(service);

      const writePromise = service.write('user-1', createSampleSnapshot('vid-concurrent-rw', 'Initial'));
      const readPromise = service.read('user-1', 'vid-concurrent-rw');

      const [, readResult] = await Promise.all([writePromise, readPromise]);
      expect(readResult).not.toBeNull();
      expect(readResult?.snapshot.videoId).toBe('vid-concurrent-rw');
    });

    it('handles message calls through the Client via Chrome Runtime Messaging', async () => {
      const service = new BackgroundCacheService();
      setupGlobalChrome(service);

      const snapshot = createSampleSnapshot('vid-client-msg');
      await writeCachedVideo('user-client', snapshot);

      const readResult = await readCachedVideo('user-client', 'vid-client-msg');
      expect(readResult).not.toBeNull();
      expect(readResult?.snapshot.title).toBe('Video vid-client-msg');

      await removeCachedUser('user-client');
      const readAfterRemove = await readCachedVideo('user-client', 'vid-client-msg');
      expect(readAfterRemove).toBeNull();
    });

    it('rejects invalid message payloads with descriptive errors', async () => {
      const service = new BackgroundCacheService();
      setupGlobalChrome(service);

      const invalidReadResponse = await service.handleMessage({
        type: 'NOETIX_CACHE_READ',
        payload: { userId: 123 }, // invalid payload
      });
      expect(invalidReadResponse?.ok).toBe(false);
      expect(invalidReadResponse?.error).toContain('Invalid cache read payload');

      const invalidWriteResponse = await service.handleMessage({
        type: 'NOETIX_CACHE_WRITE',
        payload: { userId: 'u1', snapshot: null },
      });
      expect(invalidWriteResponse?.ok).toBe(false);
      expect(invalidWriteResponse?.error).toContain('Invalid cache write payload');
    });
  });

  describe('Migration & Backward Compatibility', () => {
    it('successfully migrates v1 legacy cache to v2 per-video structure and removes legacy key', async () => {
      const legacyVideo1 = createSampleSnapshot('v1-1', 'Legacy Video 1');
      const legacyVideo2 = createSampleSnapshot('v1-2', 'Legacy Video 2');

      mockStorage.load({
        [LEGACY_STORE_KEY]: {
          'user-legacy:v1-1': legacyVideo1,
          'user-legacy:v1-2': legacyVideo2,
        },
      });

      const service = new BackgroundCacheService();
      setupGlobalChrome(service);

      // Trigger service operation (which runs migration first)
      const read1 = await service.read('user-legacy', 'v1-1');
      expect(read1).not.toBeNull();
      expect(read1?.snapshot.title).toBe('Legacy Video 1');

      const read2 = await service.read('user-legacy', 'v1-2');
      expect(read2).not.toBeNull();
      expect(read2?.snapshot.title).toBe('Legacy Video 2');

      // Verify v1 legacy store key was deleted
      const dump = mockStorage.dump();
      expect(dump[LEGACY_STORE_KEY]).toBeUndefined();

      // Verify v2 individual video storage keys exist
      expect(dump[videoStorageKey('user-legacy', 'v1-1')]).toBeDefined();
      expect(dump[videoStorageKey('user-legacy', 'v1-2')]).toBeDefined();

      // Verify v2 index exists
      const index = dump[CACHE_INDEX_KEY] as VideoCacheIndex;
      expect(index.version).toBe(2);
      expect(index.items['user-legacy:v1-1']).toBeDefined();
    });

    it('handles an empty legacy cache gracefully without errors', async () => {
      mockStorage.load({
        [LEGACY_STORE_KEY]: {},
      });

      const service = new BackgroundCacheService();
      setupGlobalChrome(service);

      const read = await service.read('user-1', 'any-vid');
      expect(read).toBeNull();

      const dump = mockStorage.dump();
      expect(dump[LEGACY_STORE_KEY]).toBeUndefined();
    });

    it('is idempotent when migration is called repeatedly', async () => {
      const legacyVideo = createSampleSnapshot('vid-repeat', 'Repeat Video');
      mockStorage.load({
        [LEGACY_STORE_KEY]: {
          'user-1:vid-repeat': legacyVideo,
        },
      });

      const storage = new CacheStorageService();
      const eviction = new CacheEvictionService(DEFAULT_CACHE_CONFIG);
      const migration = new CacheMigrationService(storage, eviction, DEFAULT_CACHE_CONFIG);

      // Run migration 1
      const res1 = await migration.migrateIfNeeded();
      expect(res1).toBe(true);

      // Run migration 2
      const res2 = await migration.migrateIfNeeded();
      expect(res2).toBe(false); // Nothing left to migrate

      const index = await storage.getIndex();
      expect(index?.items['user-1:vid-repeat']).toBeDefined();
    });

    it('does not delete legacy v1 data if migration write fails', async () => {
      mockStorage.load({
        [LEGACY_STORE_KEY]: {
          'user-1:vid-safe': createSampleSnapshot('vid-safe'),
        },
      });

      mockStorage.shouldFailSet = true;

      const storage = new CacheStorageService();
      const eviction = new CacheEvictionService(DEFAULT_CACHE_CONFIG);
      const migration = new CacheMigrationService(storage, eviction, DEFAULT_CACHE_CONFIG);

      const result = await migration.migrateIfNeeded();
      expect(result).toBe(false);

      // Crucial: v1 legacy key MUST STILL EXIST!
      const dump = mockStorage.dump();
      expect(dump[LEGACY_STORE_KEY]).toBeDefined();
    });
  });
});
