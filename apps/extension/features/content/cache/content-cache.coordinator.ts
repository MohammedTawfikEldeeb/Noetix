import { chromeStorage, type KeyValueStorage } from '../../../infrastructure/storage/chrome-storage';
import { CacheStore } from '../../../infrastructure/storage/cache/cache-store';
import type { CacheStoreConfig } from '../../../infrastructure/storage/cache/cache.types';
import { InvalidMessageError, type RuntimeHandler } from '../../../infrastructure/messaging/runtime-messaging';
import { isArrayOf, isNonEmptyString, isRecord } from '../../../shared/utils/guards';
import { createSerialQueue } from '../../../shared/utils/serial-queue';
import type { Highlight } from '../../highlights/types/highlight.types';
import { isResourceKey, parseResourceKey, type ContentSource, type ResourceKey } from '../types/content.types';
import { DEFAULT_CONTENT_CACHE_CONFIG, LEGACY_V2_PREFIX, USER_SCOPED_KEY_PREFIXES } from './content-cache.constants';
import { isArtifactPatch, isUserDataPatch } from './content-cache.guards';
import {
  CONTENT_CACHE_MESSAGES,
  type CachePatchResult,
  type CacheReadResult,
} from './content-cache.messages';
import { ContentCacheMigration, type MigrationReport } from './content-cache.migration';
import { applyArtifactPatches, applyUserDataPatches } from './content-cache.patches';
import type { ArtifactPatch, ContentArtifacts, ContentUserData, UserDataPatch } from './content-cache.types';

function requireSource(resourceKey: ResourceKey): ContentSource {
  const source = parseResourceKey(resourceKey);
  if (!source) throw new InvalidMessageError('Invalid resource key.');
  return source;
}

/**
 * The single writer for the shared content cache. Runs only in the background
 * service worker; side panels and content scripts reach it through
 * `content-cache.client.ts`.
 *
 * Every operation — including read-modify-write patches — runs inside one
 * serial queue, so two contexts patching the same entry cannot overwrite each
 * other. This is coordination within the extension on one device, not a
 * cross-device or cross-process lock.
 */
export class ContentCacheCoordinator {
  private readonly run = createSerialQueue();
  private readonly store: CacheStore;
  private readonly migration: ContentCacheMigration;
  private migrated: Promise<MigrationReport> | null = null;

  constructor(
    private readonly storage: KeyValueStorage = chromeStorage,
    config: CacheStoreConfig = DEFAULT_CONTENT_CACHE_CONFIG,
    private readonly now: () => number = Date.now,
  ) {
    this.store = new CacheStore(storage, config, now);
    this.migration = new ContentCacheMigration(storage, this.store, now);
  }

  /** Queues work after the (once-per-worker, idempotent) legacy migration. */
  private enqueue<T>(work: () => Promise<T>): Promise<T> {
    return this.run(async () => {
      // A failed or locked migration is retried on the next worker start; the
      // cache keeps working meanwhile because v3 never reads legacy keys.
      this.migrated ??= this.migration.run().catch((error: unknown): MigrationReport => {
        console.error('[Noetix] Content cache migration could not start:', error);
        return { status: 'failed', error: error instanceof Error ? error.message : String(error) };
      });
      await this.migrated;
      return work();
    });
  }

  read(userId: string, resourceKey: ResourceKey): Promise<CacheReadResult> {
    return this.enqueue(async () => {
      const [artifacts, userData] = [
        await this.store.get<ContentArtifacts>('artifacts', userId, resourceKey),
        await this.store.get<ContentUserData>('userData', userId, resourceKey),
      ];
      return {
        artifacts: artifacts ? { value: artifacts.value, stale: artifacts.stale } : null,
        userData: userData ? { value: userData.value, stale: userData.stale } : null,
      };
    });
  }

  async patchArtifacts(userId: string, resourceKey: ResourceKey, patches: ArtifactPatch[]): Promise<CachePatchResult> {
    const source = requireSource(resourceKey);
    return this.enqueue(async () => {
      const current = await this.store.get<ContentArtifacts>('artifacts', userId, resourceKey);
      const next = applyArtifactPatches(current?.value ?? null, source, patches);
      const result = await this.store.put('artifacts', userId, resourceKey, next);
      return { stored: result.stored };
    });
  }

  async patchUserData(userId: string, resourceKey: ResourceKey, patches: UserDataPatch[]): Promise<CachePatchResult> {
    const source = requireSource(resourceKey);
    return this.enqueue(async () => {
      const current = await this.store.get<ContentUserData>('userData', userId, resourceKey);
      const next = applyUserDataPatches(current?.value ?? null, source, patches, this.now());
      const result = await this.store.put('userData', userId, resourceKey, next);
      return { stored: result.stored };
    });
  }

  /** Sign-out cleanup: removes the user's cached entries and per-user UI keys, leaving other users intact. */
  removeUser(userId: string): Promise<{ removed: number }> {
    return this.enqueue(async () => {
      const removed = await this.store.removeWhere((entry) => entry.userId === userId);
      const encoded = encodeURIComponent(userId);
      const prefixes = [...USER_SCOPED_KEY_PREFIXES.map((prefix) => `${prefix}${encoded}.`), `${LEGACY_V2_PREFIX}${encoded}.`];
      const all = await this.storage.get<Record<string, unknown>>(null);
      const keys = Object.keys(all).filter((key) => prefixes.some((prefix) => key.startsWith(prefix)));
      if (keys.length) await this.storage.remove(keys);
      return { removed };
    });
  }

  /** Highlights mirrored for a webpage, for the page agent to restore on load. */
  findPageHighlights(pageId: string): Promise<Highlight[]> {
    return this.enqueue(async () => {
      const resourceKey = `webpage:${pageId}`;
      const candidates = (await this.store.entries())
        .filter((entry) => entry.kind === 'userData' && entry.resourceKey === resourceKey)
        .sort((a, b) => b.lastAccessedAt - a.lastAccessedAt);
      for (const entry of candidates) {
        const value = await this.store.peek<ContentUserData>(entry);
        if (value?.highlights.length) return value.highlights;
      }
      return [];
    });
  }

  /** Install/update maintenance: runs migration and removes orphaned keys. */
  maintenance(): Promise<{ orphansRemoved: number }> {
    return this.enqueue(async () => ({ orphansRemoved: await this.store.sweepOrphans() }));
  }

  stats() {
    return this.enqueue(() => this.store.stats());
  }

  /** Validated runtime-message handlers for `createRuntimeRouter`. */
  handlers(): Record<string, RuntimeHandler> {
    const target = (payload: unknown) => {
      if (!isRecord(payload) || !isNonEmptyString(payload.userId) || !isResourceKey(payload.resourceKey)) {
        throw new InvalidMessageError('Cache request needs a userId and a valid resourceKey.');
      }
      return { userId: payload.userId, resourceKey: payload.resourceKey, payload };
    };
    return {
      [CONTENT_CACHE_MESSAGES.read]: async (payload) => {
        const { userId, resourceKey } = target(payload);
        return this.read(userId, resourceKey);
      },
      [CONTENT_CACHE_MESSAGES.patchArtifacts]: async (payload) => {
        const { userId, resourceKey, payload: body } = target(payload);
        if (!isArrayOf(body.patches, isArtifactPatch) || !body.patches.length) throw new InvalidMessageError('Invalid artifact patches.');
        return this.patchArtifacts(userId, resourceKey, body.patches);
      },
      [CONTENT_CACHE_MESSAGES.patchUserData]: async (payload) => {
        const { userId, resourceKey, payload: body } = target(payload);
        if (!isArrayOf(body.patches, isUserDataPatch) || !body.patches.length) throw new InvalidMessageError('Invalid user-data patches.');
        return this.patchUserData(userId, resourceKey, body.patches);
      },
      [CONTENT_CACHE_MESSAGES.removeUser]: async (payload) => {
        if (!isRecord(payload) || !isNonEmptyString(payload.userId)) throw new InvalidMessageError('Cache removal needs a userId.');
        return this.removeUser(payload.userId);
      },
      [CONTENT_CACHE_MESSAGES.stats]: async () => this.stats(),
    };
  }
}
