import { chromeStorage } from '../../../infrastructure/storage/chrome-storage';
import { isRecord } from '../../../shared/utils/guards';
import type {
  DefaultTab,
  NotionConnectionInfo,
  NotionSnapshot,
  OutputLanguage,
  PreferencesSnapshot,
  SlideLength,
  SlideTheme,
  UserPreferences,
  VideoSummaryType,
  WebpageSummaryType,
} from '../types/preferences.types';

/**
 * Preference snapshot storage and normalization. Has no auth or network
 * dependencies so the background worker can use it for web-app pushes.
 */

export const OUTPUT_LANGUAGES: readonly OutputLanguage[] = ['auto', 'en', 'ar', 'ar-SA', 'ar-EG', 'es', 'fr', 'de', 'pt', 'hi', 'ja', 'ko', 'zh'];
export const VIDEO_SUMMARY_TYPES: readonly VideoSummaryType[] = ['quick', 'detailed', 'transcript'];
export const WEBPAGE_SUMMARY_TYPES: readonly WebpageSummaryType[] = ['quick', 'detailed'];
const DEFAULT_TABS: readonly DefaultTab[] = ['summary', 'transcript', 'notes', 'chat'];
export const SLIDE_THEMES: readonly SlideTheme[] = ['aurora', 'editorial', 'bold', 'swiss', 'sunset', 'notebook', 'forest', 'ocean', 'terminal', 'royal'];
export const SLIDE_LENGTHS: readonly SlideLength[] = ['short', 'standard', 'detailed'];

/** Same defaults the backend applies when no `user_preferences` row exists. */
export const DEFAULT_PREFERENCES: UserPreferences = {
  language: 'auto',
  video_summary_type: 'detailed',
  webpage_summary_type: 'detailed',
  auto_open_youtube: true,
  default_tab: 'summary',
  slide_theme: null,
  slide_length: 'standard',
};

const pick = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T =>
  typeof value === 'string' && (allowed as readonly string[]).includes(value) ? value as T : fallback;
const bool = (value: unknown, fallback: boolean) => typeof value === 'boolean' ? value : fallback;

/** Coerces untrusted input (backend, web app, old snapshots) into valid preferences. */
export function normalizePreferences(raw: unknown, base: UserPreferences = DEFAULT_PREFERENCES): UserPreferences {
  const value = isRecord(raw) ? raw : {};
  return {
    // The backend stores "auto" as NULL and returns null.
    language: value.language === null ? 'auto' : pick(value.language, OUTPUT_LANGUAGES, base.language),
    video_summary_type: pick(value.video_summary_type, VIDEO_SUMMARY_TYPES, base.video_summary_type),
    webpage_summary_type: pick(value.webpage_summary_type, WEBPAGE_SUMMARY_TYPES, base.webpage_summary_type),
    auto_open_youtube: bool(value.auto_open_youtube, base.auto_open_youtube),
    default_tab: pick(value.default_tab, DEFAULT_TABS, base.default_tab),
    slide_theme: value.slide_theme === null ? null : (SLIDE_THEMES as readonly string[]).includes(value.slide_theme as string) ? value.slide_theme as SlideTheme : base.slide_theme,
    slide_length: pick(value.slide_length, SLIDE_LENGTHS, base.slide_length),
  };
}

export const preferencesStorageKey = (userId: string) => `noetix.preferences.v2.${encodeURIComponent(userId)}`;
export const notionStorageKey = (userId: string) => `noetix.notionConnection.v1.${encodeURIComponent(userId)}`;

/** Snapshot keys from earlier releases. They only mirrored backend data, so removing them is lossless. */
const legacyPreferenceKeys = (userId: string) => [
  `noetix.outputLanguage.v1.${encodeURIComponent(userId)}`,
  `noetix.preferences.v1.${encodeURIComponent(userId)}`,
  // Superseded by the separate preference and Notion snapshots below.
  `noetix.authMeProfile.v1.${encodeURIComponent(userId)}`,
];

export async function readPreferencesSnapshot(userId: string): Promise<PreferencesSnapshot | null> {
  const key = preferencesStorageKey(userId);
  const stored = await chromeStorage.get<Record<string, unknown>>(key);
  const raw = stored[key];
  if (!isRecord(raw) || typeof raw.syncedAt !== 'number') return null;
  return { preferences: normalizePreferences(raw.preferences), syncedAt: raw.syncedAt };
}

export async function writePreferencesSnapshot(userId: string, preferences: UserPreferences, syncedAt = Date.now()): Promise<void> {
  await chromeStorage.set({ [preferencesStorageKey(userId)]: { preferences, syncedAt } satisfies PreferencesSnapshot });
}

export async function readNotionSnapshot(userId: string): Promise<NotionSnapshot | null> {
  const key = notionStorageKey(userId);
  const stored = await chromeStorage.get<Record<string, unknown>>(key);
  const raw = stored[key];
  if (!isRecord(raw) || typeof raw.cachedAt !== 'number' || !isRecord(raw.value)) return null;
  return { value: raw.value as unknown as NotionConnectionInfo, cachedAt: raw.cachedAt };
}

export async function writeNotionSnapshot(userId: string, value: NotionConnectionInfo, cachedAt = Date.now()): Promise<void> {
  await chromeStorage.set({ [notionStorageKey(userId)]: { value, cachedAt } satisfies NotionSnapshot });
}

export async function clearPreferenceSnapshots(userId: string): Promise<void> {
  await chromeStorage.remove([preferencesStorageKey(userId), notionStorageKey(userId), ...legacyPreferenceKeys(userId)]);
}
