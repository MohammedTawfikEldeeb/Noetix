import { readJson } from '../../../infrastructure/api/api-errors';
import { createSerialQueue } from '../../../shared/utils/serial-queue';
import { authenticatedFetch } from '../../auth/services/auth.service';
import type { NotionConnectionInfo, UserPreferences } from '../types/preferences.types';
import {
  clearPreferenceSnapshots,
  DEFAULT_PREFERENCES,
  normalizePreferences,
  notionStorageKey,
  preferencesStorageKey,
  readNotionSnapshot,
  readPreferencesSnapshot,
  writeNotionSnapshot,
  writePreferencesSnapshot,
} from './preferences.storage';

/**
 * Preferences and the Notion connection, each read from its own backend
 * resource: `/auth/preferences` and `/integrations/notion`. Keeping them apart
 * means a panel that only needs the output language never waits on an
 * integration, and `/auth/me` stays an identity endpoint.
 *
 * The backend is authoritative; the local snapshots give instant startup and
 * offline restoration.
 */

const CACHE_TTL = 15 * 60 * 1000;
const serializeUpdates = createSerialQueue();

const isFresh = (cachedAt: unknown) => typeof cachedAt === 'number' && Date.now() - cachedAt < CACHE_TTL;
const origin = (apiBase: string) => apiBase.trim().replace(/\/+$/, '');

type Cached<T> = { value: T; cachedAt: number };

const memoryPreferences = new Map<string, Cached<UserPreferences>>();
const pendingPreferences = new Map<string, Promise<UserPreferences>>();
const memoryNotion = new Map<string, Cached<NotionConnectionInfo>>();
const pendingNotion = new Map<string, Promise<NotionConnectionInfo>>();

/** Last known preferences, for a first paint with no await. */
export function getCachedPreferencesSync(userId: string): UserPreferences | null {
  const entry = memoryPreferences.get(userId);
  return entry && isFresh(entry.cachedAt) ? entry.value : null;
}

/** Last known Notion connection, for a first paint with no await. */
export function getCachedNotionSync(userId: string): NotionConnectionInfo | null {
  const entry = memoryNotion.get(userId);
  return entry && isFresh(entry.cachedAt) ? entry.value : null;
}

/**
 * GET /auth/preferences, cached in memory and in the local snapshot for 15
 * minutes. `force` skips the freshness check — for callers watching for a
 * change made elsewhere — but still joins an in-flight request rather than
 * starting a second one.
 */
export async function fetchPreferences(apiBase: string, userId: string, force = false): Promise<UserPreferences> {
  if (!force) {
    const memory = memoryPreferences.get(userId);
    if (memory && isFresh(memory.cachedAt)) return memory.value;
    const snapshot = await readPreferencesSnapshot(userId).catch(() => null);
    if (snapshot && isFresh(snapshot.syncedAt)) {
      memoryPreferences.set(userId, { value: snapshot.preferences, cachedAt: snapshot.syncedAt });
      return snapshot.preferences;
    }
  }
  let request = pendingPreferences.get(userId);
  if (!request) {
    request = (async () => {
      const response = await authenticatedFetch(origin(apiBase), '/auth/preferences');
      const preferences = normalizePreferences(await readJson<unknown>(response, 'Could not load preferences'));
      if (pendingPreferences.get(userId) === request) {
        memoryPreferences.set(userId, { value: preferences, cachedAt: Date.now() });
        await writePreferencesSnapshot(userId, preferences);
      }
      return preferences;
    })().finally(() => {
      if (pendingPreferences.get(userId) === request) pendingPreferences.delete(userId);
    });
    pendingPreferences.set(userId, request);
  }
  return request;
}

/** Updates the in-memory Notion cache when another context (e.g. background push) writes a newer state. */
export function syncNotionConnectionCache(userId: string, value: NotionConnectionInfo, cachedAt = Date.now()): void {
  memoryNotion.set(userId, { value, cachedAt });
}

/** GET /integrations/notion. Never serves a stale `connected: false` from cache so a newly linked workspace is picked up immediately. */
export async function fetchNotionConnection(apiBase: string, userId: string, force = false): Promise<NotionConnectionInfo> {
  if (!force) {
    const snapshot = await readNotionSnapshot(userId).catch(() => null);
    const memory = memoryNotion.get(userId);
    const newest = snapshot && (!memory || snapshot.cachedAt >= memory.cachedAt) ? snapshot : memory;
    if (newest && isFresh(newest.cachedAt) && newest.value.connected) {
      memoryNotion.set(userId, newest);
      return newest.value;
    }
  }
  let request = pendingNotion.get(userId);
  if (!request) {
    request = (async () => {
      const response = await authenticatedFetch(origin(apiBase), '/integrations/notion');
      const notion = await readJson<NotionConnectionInfo>(response, 'Could not load the Notion connection');
      memoryNotion.set(userId, { value: notion, cachedAt: Date.now() });
      await writeNotionSnapshot(userId, notion);
      return notion;
    })().finally(() => pendingNotion.delete(userId));
    pendingNotion.set(userId, request);
  }
  return request;
}

export type LoadedPreferences = { preferences: UserPreferences; source: 'snapshot' | 'backend' | 'defaults' };

/**
 * Preferences after sign-in: returns a fresh in-memory copy or any local snapshot immediately
 * (revalidating stale snapshots in the background), and awaits the backend only when no local
 * snapshot exists yet (brand-new sign-in on this device), falling back to defaults.
 */
export async function loadPreferences(apiBase: string, userId: string): Promise<LoadedPreferences> {
  const memory = memoryPreferences.get(userId);
  if (memory && isFresh(memory.cachedAt)) return { preferences: memory.value, source: 'snapshot' };
  const snapshot = await readPreferencesSnapshot(userId).catch(() => null);
  if (snapshot) {
    memoryPreferences.set(userId, { value: snapshot.preferences, cachedAt: snapshot.syncedAt });
    if (!isFresh(snapshot.syncedAt)) {
      void fetchPreferences(apiBase, userId).catch((error) => {
        console.warn('[Noetix] Could not refresh preferences:', error instanceof Error ? error.message : error);
      });
    }
    return { preferences: snapshot.preferences, source: 'snapshot' };
  }
  try {
    return { preferences: await fetchPreferences(apiBase, userId), source: 'backend' };
  } catch (error) {
    console.warn('[Noetix] Could not refresh preferences:', error instanceof Error ? error.message : error);
    return { preferences: DEFAULT_PREFERENCES, source: 'defaults' };
  }
}

/**
 * Persists preference changes through PUT /auth/preferences.
 *
 * - No request is sent when nothing actually changes.
 * - The calling UI updates its own control optimistically and reverts it if
 *   this rejects. The shared snapshot (which every panel subscribes to) is
 *   written only after the backend confirms, so no context ever acts on a
 *   preference — e.g. fetches a summary in a new language — that the backend
 *   has not stored. A failed update therefore leaves nothing to roll back.
 * - Updates are serialized so each diff is computed against the latest state.
 */
export function updatePreferences(apiBase: string, userId: string, patch: Partial<UserPreferences>): Promise<UserPreferences> {
  return serializeUpdates(async () => {
    const snapshot = await readPreferencesSnapshot(userId);
    const current = snapshot?.preferences ?? getCachedPreferencesSync(userId) ?? DEFAULT_PREFERENCES;
    const changes = Object.fromEntries(
      (Object.entries(patch) as Array<[keyof UserPreferences, unknown]>).filter(([key, value]) => value !== undefined && current[key] !== value),
    ) as Partial<UserPreferences>;
    if (!Object.keys(changes).length) return current;

    const response = await authenticatedFetch(apiBase, '/auth/preferences', { method: 'PUT', body: JSON.stringify(changes) });
    const saved = normalizePreferences(await readJson<unknown>(response, 'Could not save preferences'), { ...current, ...changes });
    memoryPreferences.set(userId, { value: saved, cachedAt: Date.now() });
    await writePreferencesSnapshot(userId, saved);
    return saved;
  });
}

/** Notifies when this user's preferences change in any context (other panel, web app push). */
export function subscribeToPreferences(userId: string, onChange: (preferences: UserPreferences) => void): () => void {
  const key = preferencesStorageKey(userId);
  const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area !== 'local' || !changes[key]?.newValue) return;
    const value = changes[key].newValue as { preferences?: unknown };
    const preferences = normalizePreferences(value.preferences);
    memoryPreferences.set(userId, { value: preferences, cachedAt: Date.now() });
    onChange(preferences);
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}

/** Notifies when this user's Notion connection changes in any context (background push, another panel). */
export function subscribeToNotionConnection(userId: string, onChange: (notion: NotionConnectionInfo) => void): () => void {
  const key = notionStorageKey(userId);
  const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area !== 'local' || !changes[key]?.newValue) return;
    const raw = changes[key].newValue as { value?: NotionConnectionInfo; cachedAt?: number };
    if (!raw?.value) return;
    memoryNotion.set(userId, { value: raw.value, cachedAt: typeof raw.cachedAt === 'number' ? raw.cachedAt : Date.now() });
    onChange(raw.value);
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}

/** Sign-out cleanup of local preference and integration snapshots. */
export async function clearPreferences(userId: string): Promise<void> {
  memoryPreferences.delete(userId);
  pendingPreferences.delete(userId);
  memoryNotion.delete(userId);
  pendingNotion.delete(userId);
  await clearPreferenceSnapshots(userId);
}
