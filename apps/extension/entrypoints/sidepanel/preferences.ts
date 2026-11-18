import { authenticatedFetch } from './auth';

const LANGUAGE_TTL = 24 * 60 * 60 * 1000;
const pendingLanguages = new Map<string, Promise<string>>();
const memoryLanguages = new Map<string, { language: string; cachedAt: number }>();

function preferenceKey(userId: string) {
  return `noetix.outputLanguage.v1.${encodeURIComponent(userId)}`;
}

export async function getOutputLanguage(apiBase: string, userId: string): Promise<{ language: string; fresh: boolean }> {
  const key = `${apiBase}:${userId}`;
  const memory = memoryLanguages.get(key);
  if (memory && Date.now() - memory.cachedAt < LANGUAGE_TTL) return { language: memory.language, fresh: true };

  const storageKey = preferenceKey(userId);
  const stored = await chrome.storage.local.get(storageKey);
  const saved = stored[storageKey] as { language?: unknown; cachedAt?: unknown } | undefined;
  if (typeof saved?.language === 'string' && typeof saved.cachedAt === 'number') {
    memoryLanguages.set(key, { language: saved.language, cachedAt: saved.cachedAt });
    if (Date.now() - saved.cachedAt < LANGUAGE_TTL) return { language: saved.language, fresh: true };
  }

  let request = pendingLanguages.get(key);
  if (!request) {
    request = (async () => {
      const response = await authenticatedFetch(apiBase, '/auth/me');
      if (!response.ok) throw new Error(`Could not load language preference (${response.status}).`);
      const profile = await response.json() as { preferences?: { language?: string | null } };
      const language = profile.preferences?.language || 'auto';
      const value = { language, cachedAt: Date.now() };
      memoryLanguages.set(key, value);
      await chrome.storage.local.set({ [storageKey]: value });
      return language;
    })().finally(() => pendingLanguages.delete(key));
    pendingLanguages.set(key, request);
  }
  return { language: await request, fresh: true };
}

export async function saveOutputLanguage(userId: string, language: string) {
  const cachedAt = Date.now();
  const value = { language: language || 'auto', cachedAt };
  await chrome.storage.local.set({ [preferenceKey(userId)]: value });
  for (const [key] of memoryLanguages) if (key.endsWith(`:${userId}`)) memoryLanguages.set(key, value);
}

export async function clearOutputLanguage(userId: string) {
  await chrome.storage.local.remove(preferenceKey(userId));
  for (const key of memoryLanguages.keys()) if (key.endsWith(`:${userId}`)) memoryLanguages.delete(key);
}
