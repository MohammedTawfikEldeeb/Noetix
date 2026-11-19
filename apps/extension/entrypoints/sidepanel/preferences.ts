import { authenticatedFetch } from './auth';

const PROFILE_TTL = 15 * 60 * 1000; // 15 minutes TTL for /auth/me data
const pendingProfiles = new Map<string, Promise<UserMeProfile>>();
const memoryProfiles = new Map<string, UserMeProfile>();

export interface NotionConnectionInfo {
  connected: boolean;
  workspace_name?: string | null;
  target_page_id?: string | null;
  target_page_name?: string | null;
  pages?: Array<{ id: string; title: string; url?: string }>;
}

export interface UserMeProfile {
  id: string;
  display_name: string | null;
  avatar_url: string | null;
  created_at: string;
  preferences: {
    language: string;
    default_summary_type: string;
    default_export_format: string;
    auto_open_youtube: boolean;
    default_tab: string;
    obsidian_vault_path: string;
    obsidian_timestamps: boolean;
    obsidian_metadata: boolean;
    obsidian_tag_style: string;
    ai_training_opt_out: boolean;
    telemetry_sharing: boolean;
  };
  integrations: {
    notion: NotionConnectionInfo;
  };
  cachedAt?: number;
}

function profileStorageKey(userId: string) {
  return `noetix.authMeProfile.v1.${encodeURIComponent(userId)}`;
}

export function getCachedProfileSync(userId: string): UserMeProfile | null {
  const mem = memoryProfiles.get(userId);
  if (mem && typeof mem.cachedAt === 'number' && Date.now() - mem.cachedAt < PROFILE_TTL) {
    return mem;
  }
  return null;
}

export async function getAuthMeProfile(apiBase: string, userId: string, force = false): Promise<UserMeProfile> {
  const normalizedBase = apiBase.trim().replace(/\/+$/, '');
  const mem = memoryProfiles.get(userId);
  if (!force && mem && typeof mem.cachedAt === 'number' && Date.now() - mem.cachedAt < PROFILE_TTL) {
    return mem;
  }

  const storageKey = profileStorageKey(userId);
  if (!force && !mem) {
    const stored = await chrome.storage.local.get(storageKey);
    const saved = stored[storageKey] as UserMeProfile | undefined;
    if (saved && typeof saved.cachedAt === 'number' && Date.now() - saved.cachedAt < PROFILE_TTL) {
      memoryProfiles.set(userId, saved);
      return saved;
    }
  }

  let request = pendingProfiles.get(userId);
  if (!request || force) {
    request = (async () => {
      const response = await authenticatedFetch(normalizedBase, '/auth/me');
      if (!response.ok) throw new Error(`Could not load profile (${response.status}).`);
      const data = await response.json() as UserMeProfile;
      const loaded: UserMeProfile = {
        ...data,
        cachedAt: Date.now(),
      };
      memoryProfiles.set(userId, loaded);
      await chrome.storage.local.set({ [storageKey]: loaded });
      return loaded;
    })().finally(() => pendingProfiles.delete(userId));
    pendingProfiles.set(userId, request);
  }
  return request;
}

export async function updateCachedNotionTarget(userId: string, targetPageId: string, targetPageName: string) {
  const mem = memoryProfiles.get(userId);
  if (mem && mem.integrations?.notion) {
    mem.integrations.notion.connected = true;
    mem.integrations.notion.target_page_id = targetPageId;
    mem.integrations.notion.target_page_name = targetPageName;
    mem.cachedAt = Date.now();
    await chrome.storage.local.set({ [profileStorageKey(userId)]: mem });
  }
}

export async function getOutputLanguage(apiBase: string, userId: string): Promise<{ language: string; summaryType: string; fresh: boolean }> {
  try {
    const profile = await getAuthMeProfile(apiBase, userId);
    return {
      language: profile.preferences?.language || 'auto',
      summaryType: profile.preferences?.default_summary_type || 'detailed',
      fresh: true,
    };
  } catch {
    return { language: 'auto', summaryType: 'detailed', fresh: false };
  }
}

export async function saveOutputLanguage(userId: string, language: string, summaryType?: string) {
  const mem = memoryProfiles.get(userId);
  if (mem && mem.preferences) {
    mem.preferences.language = language || 'auto';
    if (summaryType) mem.preferences.default_summary_type = summaryType;
    mem.cachedAt = Date.now();
    await chrome.storage.local.set({ [profileStorageKey(userId)]: mem });
  }
}

export function preferenceStorageKey(userId: string) { return profileStorageKey(userId); }

export async function clearOutputLanguage(userId: string) {
  await chrome.storage.local.remove(profileStorageKey(userId));
  memoryProfiles.delete(userId);
}
