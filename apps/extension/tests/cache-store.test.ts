import { describe, expect, it } from 'vitest';
import { CacheStore } from '../infrastructure/storage/cache/cache-store';
import { INDEX_ENTRY_OVERHEAD_BYTES, selectEvictions } from '../infrastructure/storage/cache/cache-policy';
import type { CacheIndexEntry, CacheStoreConfig } from '../infrastructure/storage/cache/cache.types';
import { MemoryStorage } from './helpers/memory-storage';

const DAY = 86_400_000;

function config(overrides: Partial<CacheStoreConfig['policies']['artifacts']> = {}, throttle = 60_000): CacheStoreConfig {
  return {
    indexKey: 'test.index',
    keyPrefix: 'test.',
    accessThrottleMs: throttle,
    policies: {
      artifacts: { ttlMs: 30 * DAY, staleAfterMs: 7 * DAY, maxEntries: 100, maxBytes: 1_000_000, ...overrides },
      userData: { ttlMs: null, staleAfterMs: 0, maxEntries: 100, maxBytes: 1_000_000 },
    },
  };
}

function setup(overrides?: Partial<CacheStoreConfig['policies']['artifacts']>, throttle?: number) {
  const storage = new MemoryStorage();
  let now = 1_000_000;
  const store = new CacheStore(storage, config(overrides, throttle), () => now);
  return { storage, store, advance: (ms: number) => { now += ms; }, now: () => now };
}

describe('CacheStore', () => {
  it('returns null on a miss and the value on a hit', async () => {
    const { store } = setup();
    expect(await store.get('artifacts', 'u1', 'youtube:a')).toBeNull();
    await store.put('artifacts', 'u1', 'youtube:a', { title: 'A' });
    const hit = await store.get<{ title: string }>('artifacts', 'u1', 'youtube:a');
    expect(hit?.value).toEqual({ title: 'A' });
    expect(hit?.stale).toBe(false);
  });

  it('stores each entry under its own key and writes entry + index in one call', async () => {
    const { storage, store } = setup();
    await store.put('artifacts', 'u1', 'youtube:a', { n: 1 });
    await store.put('artifacts', 'u1', 'youtube:b', { n: 2 });
    expect(storage.keys('test.artifacts.')).toHaveLength(2);
    const lastWrite = storage.setCalls.at(-1)!;
    expect(Object.keys(lastWrite).sort()).toEqual([store.storageKey('artifacts', 'u1', 'youtube:b'), 'test.index'].sort());
    // Writing b never rewrote a's data.
    expect(lastWrite[store.storageKey('artifacts', 'u1', 'youtube:a')]).toBeUndefined();
  });

  it('flags entries stale after staleAfterMs and expires them after ttlMs', async () => {
    const { store, advance } = setup();
    await store.put('artifacts', 'u1', 'youtube:a', { n: 1 });
    advance(8 * DAY);
    expect((await store.get('artifacts', 'u1', 'youtube:a'))?.stale).toBe(true);
    advance(23 * DAY);
    expect(await store.get('artifacts', 'u1', 'youtube:a')).toBeNull();
  });

  it('evicts TTL-expired entries on the next write', async () => {
    const { storage, store, advance } = setup();
    await store.put('artifacts', 'u1', 'youtube:old', { n: 1 });
    advance(31 * DAY);
    await store.put('artifacts', 'u1', 'youtube:new', { n: 2 });
    expect(storage.keys('test.artifacts.')).toEqual([store.storageKey('artifacts', 'u1', 'youtube:new')]);
  });

  it('throttles access tracking: reads within the interval do not write', async () => {
    const { storage, store, advance } = setup({}, 60_000);
    await store.put('artifacts', 'u1', 'youtube:a', { n: 1 });
    const writes = storage.setCalls.length;
    advance(1_000);
    await store.get('artifacts', 'u1', 'youtube:a');
    await store.get('artifacts', 'u1', 'youtube:a');
    expect(storage.setCalls.length).toBe(writes);
    advance(60_000);
    await store.get('artifacts', 'u1', 'youtube:a');
    expect(storage.setCalls.length).toBe(writes + 1);
    // Only the small index is rewritten, never the entry itself.
    expect(Object.keys(storage.setCalls.at(-1)!)).toEqual(['test.index']);
  });

  it('applies LRU eviction against a global entry limit shared by all users', async () => {
    const { storage, store, advance } = setup({ maxEntries: 2 }, 0);
    await store.put('artifacts', 'u1', 'youtube:a', { n: 1 });
    advance(10);
    await store.put('artifacts', 'u2', 'youtube:b', { n: 2 });
    advance(10);
    await store.get('artifacts', 'u1', 'youtube:a'); // a is now most recently used
    advance(10);
    await store.put('artifacts', 'u3', 'youtube:c', { n: 3 });
    expect(await store.get('artifacts', 'u2', 'youtube:b')).toBeNull();
    expect(await store.get('artifacts', 'u1', 'youtube:a')).not.toBeNull();
    expect(storage.keys('test.artifacts.')).toHaveLength(2);
  });

  it('enforces an extension-wide byte budget (not per user) including metadata overhead', async () => {
    const payload = { text: 'x'.repeat(400) };
    const { store, advance } = setup({ maxBytes: 2 * (400 + INDEX_ENTRY_OVERHEAD_BYTES + 60) });
    await store.put('artifacts', 'alice', 'youtube:a', payload);
    advance(10);
    await store.put('artifacts', 'bob', 'youtube:b', payload);
    advance(10);
    await store.put('artifacts', 'carol', 'youtube:c', payload);
    const stats = await store.stats();
    expect(stats.entries).toBe(2);
    expect(stats.bytesByKind.artifacts).toBeLessThanOrEqual(2 * (400 + INDEX_ENTRY_OVERHEAD_BYTES + 60));
    expect(await store.get('artifacts', 'alice', 'youtube:a')).toBeNull();
  });

  it('keeps kinds on separate budgets: artifact pressure never evicts user-data mirrors', async () => {
    const { store, advance } = setup({ maxEntries: 1 });
    await store.put('userData', 'u1', 'webpage:p', { notes: [{ id: 'n1' }] });
    advance(10);
    await store.put('artifacts', 'u1', 'youtube:a', { n: 1 });
    advance(10);
    await store.put('artifacts', 'u1', 'youtube:b', { n: 2 });
    expect(await store.get('userData', 'u1', 'webpage:p')).not.toBeNull();
  });

  it('refuses entries larger than the whole budget and drops the outdated copy', async () => {
    const { store } = setup({ maxBytes: 600 });
    await store.put('artifacts', 'u1', 'youtube:a', { n: 1 });
    const result = await store.put('artifacts', 'u1', 'youtube:a', { text: 'x'.repeat(2_000) });
    expect(result).toEqual({ stored: false, reason: 'too_large' });
    expect(await store.get('artifacts', 'u1', 'youtube:a')).toBeNull();
  });

  it('frees space and retries once on a quota error', async () => {
    const { storage, store, advance } = setup();
    for (const id of ['a', 'b', 'c', 'd']) { await store.put('artifacts', 'u1', `youtube:${id}`, { id }); advance(10); }
    storage.failNextSets = 1;
    const result = await store.put('artifacts', 'u1', 'youtube:e', { id: 'e' });
    expect(result.stored).toBe(true);
    expect(await store.get('artifacts', 'u1', 'youtube:e')).not.toBeNull();
    expect(await store.get('artifacts', 'u1', 'youtube:a')).toBeNull(); // oldest freed
  });

  it('surfaces a StorageError when the retry also fails, leaving the index consistent', async () => {
    const { storage, store } = setup();
    await store.put('artifacts', 'u1', 'youtube:a', { id: 'a' });
    storage.failNextSets = 2;
    await expect(store.put('artifacts', 'u1', 'youtube:b', { id: 'b' })).rejects.toMatchObject({ name: 'StorageError', quotaExceeded: true });
    const index = await store.readIndex();
    expect(Object.values(index.entries).map((entry) => entry.resourceKey)).not.toContain('youtube:b');
  });

  it('rethrows non-quota storage errors', async () => {
    const { storage, store } = setup();
    storage.failure = new Error('IO error');
    storage.failNextSets = 1;
    await expect(store.put('artifacts', 'u1', 'youtube:a', { id: 'a' })).rejects.toThrow('IO error');
  });

  it('repairs a dangling index record on read', async () => {
    const { storage, store } = setup();
    await store.put('artifacts', 'u1', 'youtube:a', { id: 'a' });
    delete storage.data[store.storageKey('artifacts', 'u1', 'youtube:a')];
    expect(await store.get('artifacts', 'u1', 'youtube:a')).toBeNull();
    expect(Object.keys((await store.readIndex()).entries)).toHaveLength(0);
  });

  it('sweeps orphaned keys under its prefix only', async () => {
    const { storage, store } = setup();
    await store.put('artifacts', 'u1', 'youtube:a', { id: 'a' });
    storage.data['test.artifacts.orphan'] = { leaked: true };
    storage.data['unrelated.key'] = 1;
    expect(await store.sweepOrphans()).toBe(1);
    expect(storage.data['unrelated.key']).toBe(1);
    expect(await store.get('artifacts', 'u1', 'youtube:a')).not.toBeNull();
  });

  it('removes only matching entries', async () => {
    const { store } = setup();
    await store.put('artifacts', 'u1', 'youtube:a', { id: 'a' });
    await store.put('userData', 'u1', 'youtube:a', { id: 'a' });
    await store.put('artifacts', 'u2', 'youtube:a', { id: 'a' });
    expect(await store.removeWhere((entry) => entry.userId === 'u1')).toBe(2);
    expect(await store.get('artifacts', 'u2', 'youtube:a')).not.toBeNull();
  });
});

describe('selectEvictions', () => {
  const entry = (resourceKey: string, lastAccessedAt: number, byteSize = 10, updatedAt = lastAccessedAt): CacheIndexEntry =>
    ({ kind: 'artifacts', userId: 'u', resourceKey, storageKey: resourceKey, byteSize, updatedAt, lastAccessedAt });

  it('never evicts the protected (just written) entry while others remain', () => {
    const entries = { a: entry('a', 1, 100), b: entry('b', 2, 100) };
    const evicted = selectEvictions(entries, 'artifacts', { ttlMs: null, staleAfterMs: 0, maxEntries: 1, maxBytes: 1_000 }, 10, 'a');
    expect(evicted).toEqual(['b']);
  });
});
