import { authenticatedFetch } from './auth';

const LANGUAGE_TTL = 24 * 60 * 60 * 1000;
const pendingLanguages = new Map<string, Promise<{ language: string; summaryType: string }>>();
const memoryLanguages = new Map<string, { language: string; summaryType: string; cachedAt: number }>();

function preferenceKey(userId: string) {
  return `noetix.outputLanguage.v1.${encodeURIComponent(userId)}`;
}

export async function getOutputLanguage(apiBase: string, userId: string): Promise<{ language: string; summaryType: string; fresh: boolean }> {
  const key = `${apiBase}:${userId}`;
  const memory = memoryLanguages.get(key);
  if (memory && Date.now() - memory.cachedAt < LANGUAGE_TTL) return { language: memory.language, summaryType: memory.summaryType, fresh: true };

  const storageKey = preferenceKey(userId);
  const stored = await chrome.storage.local.get(storageKey);
  const saved = stored[storageKey] as { language?: unknown; summaryType?: unknown; cachedAt?: unknown } | undefined;
  if (typeof saved?.language === 'string' && typeof saved.cachedAt === 'number') {
    const value = { language: saved.language, summaryType: typeof saved.summaryType === 'string' ? saved.summaryType : 'detailed', cachedAt: saved.cachedAt };
    memoryLanguages.set(key, value);
    if (Date.now() - saved.cachedAt < LANGUAGE_TTL) return { language: value.language, summaryType: value.summaryType, fresh: true };
  }

  let request = pendingLanguages.get(key);
  if (!request) {
    request = (async () => {
      const response = await authenticatedFetch(apiBase, '/auth/me');
      if (!response.ok) throw new Error(`Could not load language preference (${response.status}).`);
      const profile = await response.json() as { preferences?: { language?: string | null; default_summary_type?: string } };
      const language = profile.preferences?.language || 'auto';
      const summaryType = ['quick', 'detailed', 'transcript'].includes(profile.preferences?.default_summary_type || '') ? profile.preferences!.default_summary_type! : 'detailed';
      const value = { language, summaryType, cachedAt: Date.now() };
      memoryLanguages.set(key, value);
      await chrome.storage.local.set({ [storageKey]: value });
      return { language, summaryType };
    })().finally(() => pendingLanguages.delete(key));
    pendingLanguages.set(key, request);
  }
  return { ...(await request), fresh: true };
}

export async function saveOutputLanguage(userId: string, language: string, summaryType?: string) {
  const cachedAt = Date.now();
  const storageKey = preferenceKey(userId);
  const old = await chrome.storage.local.get(storageKey);
  const prior = old[storageKey] as { summaryType?: string } | undefined;
  const value = { language: language || 'auto', summaryType: summaryType || prior?.summaryType || 'detailed', cachedAt };
  await chrome.storage.local.set({ [storageKey]: value });
  for (const [key] of memoryLanguages) if (key.endsWith(`:${userId}`)) memoryLanguages.set(key, value);
}

export function preferenceStorageKey(userId: string) { return preferenceKey(userId); }

export async function clearOutputLanguage(userId: string) {
  await chrome.storage.local.remove(preferenceKey(userId));
  for (const key of memoryLanguages.keys()) if (key.endsWith(`:${userId}`)) memoryLanguages.delete(key);
}
