import { readJson } from '../../../infrastructure/api/api-errors';
import { chromeStorage } from '../../../infrastructure/storage/chrome-storage';
import { createSerialQueue } from '../../../shared/utils/serial-queue';
import { authenticatedFetch } from '../../auth/services/auth.service';
import type { UserMeProfile, UserPreferences } from '../types/preferences.types';
import {
  clearPreferenceSnapshots,
  DEFAULT_PREFERENCES,
  normalizePreferences,
  preferencesStorageKey,
  profileStorageKey,
  readPreferencesSnapshot,
  writePreferencesSnapshot,
} from './preferences.storage';

/**
 * User profile and preferences. The backend (`/auth/me`, `/auth/preferences`)
 * is authoritative; the local snapshot gives instant startup and offline
 * restoration.
 */

const PROFILE_TTL = 15 * 60 * 1000;
const pendingProfiles = new Map<string, Promise<UserMeProfile>>();
const memoryProfiles = new Map<string, UserMeProfile>();
const serializeUpdates = createSerialQueue();

const isFresh = (cachedAt: unknown) => typeof cachedAt === 'number' && Date.now() - cachedAt < PROFILE_TTL;

export function getCachedProfileSync(userId: string): UserMeProfile | null {
  const profile = memoryProfiles.get(userId);
  return profile && isFresh(profile.cachedAt) ? profile : null;
}

/** GET /auth/me with memory + storage caching (15 min) and request de-duplication. */
export async function getAuthMeProfile(apiBase: string, userId: string, force = false): Promise<UserMeProfile> {
  const memory = memoryProfiles.get(userId);
  if (!force && memory && isFresh(memory.cachedAt)) return memory;

  const storageKey = profileStorageKey(userId);
  if (!force && !memory) {
    const stored = (await chromeStorage.get<Record<string, unknown>>(storageKey))[storageKey] as UserMeProfile | undefined;
    if (stored && isFresh(stored.cachedAt)) {
      memoryProfiles.set(userId, stored);
      return stored;
    }
  }

  let request = force ? undefined : pendingProfiles.get(userId);
  if (!request) {
    request = (async () => {
      const response = await authenticatedFetch(apiBase.trim().replace(/\/+$/, ''), '/auth/me');
      const data = await readJson<UserMeProfile>(response, 'Could not load profile');
      const loaded: UserMeProfile = { ...data, preferences: normalizePreferences(data.preferences), cachedAt: Date.now() };
      memoryProfiles.set(userId, loaded);
      await chromeStorage.set({ [storageKey]: loaded });
      await writePreferencesSnapshot(userId, loaded.preferences);
      return loaded;
    })().finally(() => pendingProfiles.delete(userId));
    pendingProfiles.set(userId, request);
  }
  return request;
}

export async function updateCachedNotionTarget(userId: string, targetPageId: string, targetPageName: string): Promise<void> {
  const profile = memoryProfiles.get(userId);
  if (!profile?.integrations?.notion) return;
  profile.integrations.notion = { ...profile.integrations.notion, connected: true, target_page_id: targetPageId, target_page_name: targetPageName };
  profile.cachedAt = Date.now();
  await chromeStorage.set({ [profileStorageKey(userId)]: profile });
}

export type LoadedPreferences = { preferences: UserPreferences; source: 'snapshot' | 'backend' | 'defaults' };

/**
 * Preferences after sign-in: a fresh local snapshot, else the backend, else
 * the last known snapshot (offline restore), else defaults.
 */
export async function loadPreferences(apiBase: string, userId: string): Promise<LoadedPreferences> {
  const snapshot = await readPreferencesSnapshot(userId).catch(() => null);
  if (snapshot && isFresh(snapshot.syncedAt)) return { preferences: snapshot.preferences, source: 'snapshot' };
  try {
    const profile = await getAuthMeProfile(apiBase, userId, Boolean(snapshot));
    return { preferences: profile.preferences, source: 'backend' };
  } catch (error) {
    console.warn('[Noetix] Could not refresh preferences:', error instanceof Error ? error.message : error);
    return snapshot ? { preferences: snapshot.preferences, source: 'snapshot' } : { preferences: DEFAULT_PREFERENCES, source: 'defaults' };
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
    const current = snapshot?.preferences ?? getCachedProfileSync(userId)?.preferences ?? DEFAULT_PREFERENCES;
    const changes = Object.fromEntries(
      (Object.entries(patch) as Array<[keyof UserPreferences, unknown]>).filter(([key, value]) => value !== undefined && current[key] !== value),
    ) as Partial<UserPreferences>;
    if (!Object.keys(changes).length) return current;

    const response = await authenticatedFetch(apiBase, '/auth/preferences', { method: 'PUT', body: JSON.stringify(changes) });
    const saved = normalizePreferences(await readJson<unknown>(response, 'Could not save preferences'), { ...current, ...changes });
    await writePreferencesSnapshot(userId, saved);
    const profile = memoryProfiles.get(userId);
    if (profile) {
      profile.preferences = saved;
      await chromeStorage.set({ [profileStorageKey(userId)]: profile });
    }
    return saved;
  });
}

/** Notifies when this user's preferences change in any context (other panel, web app push). */
export function subscribeToPreferences(userId: string, onChange: (preferences: UserPreferences) => void): () => void {
  const key = preferencesStorageKey(userId);
  const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area !== 'local' || !changes[key]?.newValue) return;
    const value = changes[key].newValue as { preferences?: unknown };
    onChange(normalizePreferences(value.preferences));
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}

/** Sign-out cleanup of local profile/preference snapshots. */
export async function clearPreferences(userId: string): Promise<void> {
  memoryProfiles.delete(userId);
  pendingProfiles.delete(userId);
  await clearPreferenceSnapshots(userId);
}
