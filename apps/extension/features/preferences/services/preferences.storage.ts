import { chromeStorage } from '../../../infrastructure/storage/chrome-storage';
import { isRecord } from '../../../shared/utils/guards';
import type {
  DefaultTab,
  ExportFormat,
  ObsidianTagStyle,
  OutputLanguage,
  PreferencesSnapshot,
  SummaryType,
  UserPreferences,
} from '../types/preferences.types';

/**
 * Preference snapshot storage and normalization. Has no auth or network
 * dependencies so the background worker can use it for web-app pushes.
 */

export const OUTPUT_LANGUAGES: readonly OutputLanguage[] = ['auto', 'en', 'ar', 'ar-SA', 'ar-EG', 'es', 'fr', 'de', 'pt', 'hi', 'ja', 'ko', 'zh'];
const SUMMARY_TYPES: readonly SummaryType[] = ['quick', 'detailed', 'transcript'];
const EXPORT_FORMATS: readonly ExportFormat[] = ['markdown', 'txt', 'obsidian', 'notion'];
const DEFAULT_TABS: readonly DefaultTab[] = ['summary', 'transcript', 'notes', 'chat'];
const TAG_STYLES: readonly ObsidianTagStyle[] = ['camelCase', 'hyphenated', 'spaced'];

/** Same defaults the backend applies when no `user_preferences` row exists. */
export const DEFAULT_PREFERENCES: UserPreferences = {
  language: 'auto',
  default_summary_type: 'detailed',
  default_export_format: 'markdown',
  auto_open_youtube: true,
  default_tab: 'summary',
  obsidian_vault_path: 'Knowledge/Noetix-Sync',
  obsidian_timestamps: true,
  obsidian_metadata: true,
  obsidian_tag_style: 'hyphenated',
  ai_training_opt_out: true,
  telemetry_sharing: false,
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
    default_summary_type: pick(value.default_summary_type, SUMMARY_TYPES, base.default_summary_type),
    default_export_format: pick(value.default_export_format, EXPORT_FORMATS, base.default_export_format),
    auto_open_youtube: bool(value.auto_open_youtube, base.auto_open_youtube),
    default_tab: pick(value.default_tab, DEFAULT_TABS, base.default_tab),
    obsidian_vault_path: typeof value.obsidian_vault_path === 'string' && value.obsidian_vault_path.trim()
      ? value.obsidian_vault_path : base.obsidian_vault_path,
    obsidian_timestamps: bool(value.obsidian_timestamps, base.obsidian_timestamps),
    obsidian_metadata: bool(value.obsidian_metadata, base.obsidian_metadata),
    obsidian_tag_style: pick(value.obsidian_tag_style, TAG_STYLES, base.obsidian_tag_style),
    ai_training_opt_out: bool(value.ai_training_opt_out, base.ai_training_opt_out),
    telemetry_sharing: bool(value.telemetry_sharing, base.telemetry_sharing),
  };
}

export const preferencesStorageKey = (userId: string) => `noetix.preferences.v2.${encodeURIComponent(userId)}`;
export const profileStorageKey = (userId: string) => `noetix.authMeProfile.v1.${encodeURIComponent(userId)}`;

/** Snapshot keys from earlier releases. They only mirrored backend data, so removing them is lossless. */
const legacyPreferenceKeys = (userId: string) => [
  `noetix.outputLanguage.v1.${encodeURIComponent(userId)}`,
  `noetix.preferences.v1.${encodeURIComponent(userId)}`,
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

export async function clearPreferenceSnapshots(userId: string): Promise<void> {
  await chromeStorage.remove([preferencesStorageKey(userId), profileStorageKey(userId), ...legacyPreferenceKeys(userId)]);
}
