export type CachedVideoSnapshot = {
  videoId: string;
  contentId: string | null;
  title: string;
  transcript: { text: string; start_seconds: number; duration_seconds?: number | null }[];
  transcriptLanguage?: string | null;
  webpage?: { url: string; pageId: string; text: string; summary: string; summaryLanguage?: string; summaryType?: string; selectionSummaries: { id: string; text: string; selected_text: string }[]; selectionSummariesByLanguage?: Record<string, { id: string; text: string; selected_text: string }[]> };
  summaries: Record<string, { text: string; savedAt: number }>;
  notes: { id: string; body: string; start_seconds: number | null; source_text?: string | null; instruction?: string | null; created_at?: string }[];
  highlights: { id: string; selected_text: string; start_seconds: number | null; color?: 'blue' | 'yellow' | 'green' | 'pink'; anchor_data?: { exact: string; prefix: string; suffix: string } | null }[];
  conversations: { id: string; title?: string }[];
  chatHistories: Record<string, { role: 'user' | 'assistant'; body: string }[]>;
  suggestions: Record<string, { question: string; context: string; icon: 'idea' | 'evidence' | 'connection' }[]>;
  updatedAt: number;
  lastAccessedAt: number;
};

type CacheStore = Record<string, CachedVideoSnapshot>;
const STORE_KEY = 'noetix.videoCache.v1';
const TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_VIDEOS = 100;
const MAX_BYTES = 5 * 1024 * 1024;
let cacheQueue = Promise.resolve();

function serialized<T>(work: () => Promise<T>): Promise<T> {
  const result = cacheQueue.then(work, work);
  cacheQueue = result.then(() => undefined, () => undefined);
  return result;
}

function cacheKey(userId: string, videoId: string) {
  return `${encodeURIComponent(userId)}:${videoId}`;
}

function jsonBytes(value: unknown) {
  return new TextEncoder().encode(JSON.stringify(value)).length;
}

export async function readCachedVideo(userId: string, videoId: string): Promise<{ snapshot: CachedVideoSnapshot; stale: boolean } | null> {
  return serialized(async () => {
    const stored = await chrome.storage.local.get(STORE_KEY);
    const cache = (stored[STORE_KEY] && typeof stored[STORE_KEY] === 'object' ? stored[STORE_KEY] : {}) as CacheStore;
    const key = cacheKey(userId, videoId);
    const snapshot = cache[key];
    if (!snapshot || snapshot.videoId !== videoId) return null;
    const now = Date.now();
    const updated = { ...snapshot, lastAccessedAt: now };
    cache[key] = updated;
    await chrome.storage.local.set({ [STORE_KEY]: cache });
    return { snapshot: updated, stale: now - snapshot.updatedAt > TTL_MS };
  });
}

export async function writeCachedVideo(userId: string, snapshot: CachedVideoSnapshot) {
  return serialized(async () => {
    const stored = await chrome.storage.local.get(STORE_KEY);
    const cache = (stored[STORE_KEY] && typeof stored[STORE_KEY] === 'object' ? stored[STORE_KEY] : {}) as CacheStore;
    const now = Date.now();
    const key = cacheKey(userId, snapshot.videoId);
    cache[key] = { ...snapshot, updatedAt: now, lastAccessedAt: now };
    const accountPrefix = `${encodeURIComponent(userId)}:`;
    const accountEntries = () => Object.entries(cache).filter(([entryKey]) => entryKey.startsWith(accountPrefix));

    for (const [entryKey, entry] of accountEntries()) {
      if (entryKey !== key && now - entry.updatedAt > TTL_MS) delete cache[entryKey];
    }
    const entries = accountEntries().sort((a, b) => a[1].lastAccessedAt - b[1].lastAccessedAt);
    let bytes = entries.reduce((total, [, entry]) => total + jsonBytes(entry), 0);
    while (entries.length > MAX_VIDEOS || bytes > MAX_BYTES) {
      const [oldestKey, oldest] = entries.shift()!;
      delete cache[oldestKey];
      bytes -= jsonBytes(oldest);
    }
    await chrome.storage.local.set({ [STORE_KEY]: cache });
  });
}

export async function removeCachedUser(userId: string) {
  return serialized(async () => {
    const allStored = await chrome.storage.local.get(null);
    const stored = allStored;
    const cache = (stored[STORE_KEY] && typeof stored[STORE_KEY] === 'object' ? stored[STORE_KEY] : {}) as CacheStore;
    const encodedUserId = encodeURIComponent(userId);
    const prefix = `${encodedUserId}:`;
    for (const key of Object.keys(cache)) if (key.startsWith(prefix)) delete cache[key];
    const removeKeys = Object.keys(allStored).filter((key) =>
      key.startsWith(`noetixChatQuestionSuggestions.v6.${encodedUserId}.`) || key.startsWith(`noetixAskedChatQuestions.v2.${encodedUserId}.`));
    await Promise.all([chrome.storage.local.set({ [STORE_KEY]: cache }), chrome.storage.local.remove(removeKeys)]);
  });
}
