/**
 * Generic cache types. They describe *how* entries are tracked, never *what*
 * a feature stores in them.
 */

/**
 * Entry classes with independent budgets:
 * - `artifacts`: regenerable content (transcripts, generated summaries, page text).
 * - `userData`: read-only mirrors of backend-owned records (notes, highlights,
 *   chat). Evicting a mirror never loses data — the backend stays authoritative,
 *   and mirrors are only written after a successful backend response.
 */
export type CacheKind = 'artifacts' | 'userData';

export interface CachePolicy {
  /** Entries older than this (by `updatedAt`) are evicted. `null` disables TTL. */
  ttlMs: number | null;
  /** Entries older than this are returned flagged `stale` so callers revalidate. */
  staleAfterMs: number;
  /** Extension-wide maximum entry count for this kind (all users combined). */
  maxEntries: number;
  /** Extension-wide byte budget for this kind (all users combined). */
  maxBytes: number;
}

export interface CacheStoreConfig {
  indexKey: string;
  keyPrefix: string;
  policies: Record<CacheKind, CachePolicy>;
  /** Minimum interval between `lastAccessedAt` writes for one entry. */
  accessThrottleMs: number;
}

export interface CacheIndexEntry {
  kind: CacheKind;
  userId: string;
  resourceKey: string;
  storageKey: string;
  /** Estimated bytes: value JSON + storage key + index-entry overhead. */
  byteSize: number;
  updatedAt: number;
  lastAccessedAt: number;
}

export interface CacheIndex {
  version: 3;
  entries: Record<string, CacheIndexEntry>;
  updatedAt: number;
}

export interface CacheReadResult<T> {
  value: T;
  stale: boolean;
  updatedAt: number;
}

export type CacheWriteResult =
  | { stored: true; evicted: number }
  | { stored: false; reason: 'too_large' };
