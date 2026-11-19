import type { CacheIndexEntry, CacheKind, CachePolicy } from './cache.types';

/**
 * Bytes added to every entry's estimate for its index record and storage key
 * bookkeeping, so many tiny entries cannot slip past the byte budget.
 */
export const INDEX_ENTRY_OVERHEAD_BYTES = 256;

/**
 * Pure eviction decision for one cache kind.
 *
 * 1. TTL: drop every entry whose `updatedAt` is older than `ttlMs`.
 * 2. Budget: drop least-recently-accessed entries until both the global
 *    entry count and the global byte budget are satisfied.
 *
 * `protectedKey` (the entry being written) is never chosen while other
 * candidates remain, so a write cannot evict itself.
 */
export function selectEvictions(
  entries: Record<string, CacheIndexEntry>,
  kind: CacheKind,
  policy: CachePolicy,
  now: number,
  protectedKey?: string,
): string[] {
  const evict: string[] = [];
  const survivors: Array<[string, CacheIndexEntry]> = [];

  for (const [key, entry] of Object.entries(entries)) {
    if (entry.kind !== kind) continue;
    if (key !== protectedKey && policy.ttlMs !== null && now - entry.updatedAt > policy.ttlMs) {
      evict.push(key);
    } else {
      survivors.push([key, entry]);
    }
  }

  survivors.sort((a, b) => a[1].lastAccessedAt - b[1].lastAccessedAt);
  let totalBytes = survivors.reduce((sum, [, entry]) => sum + entry.byteSize, 0);
  let count = survivors.length;

  for (const [key, entry] of survivors) {
    if (count <= policy.maxEntries && totalBytes <= policy.maxBytes) break;
    if (key === protectedKey) continue;
    evict.push(key);
    count -= 1;
    totalBytes -= entry.byteSize;
  }

  return evict;
}

/** Oldest-accessed evictable entries, used to free space after a quota error. */
export function selectQuotaRelief(
  entries: Record<string, CacheIndexEntry>,
  kind: CacheKind,
  fraction: number,
  protectedKey?: string,
): string[] {
  const candidates = Object.entries(entries)
    .filter(([key, entry]) => entry.kind === kind && key !== protectedKey)
    .sort((a, b) => a[1].lastAccessedAt - b[1].lastAccessedAt);
  const take = Math.max(1, Math.ceil(candidates.length * fraction));
  return candidates.slice(0, take).map(([key]) => key);
}
