import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { supabase } from '../features/auth/services/auth.service';
import { getConversationMessages, listConversations, sendChatMessage } from '../features/chat/services/chat.api';
import { isValidSuggestionSet, toSuggestionSet } from '../features/chat/utils/question-suggestions';
import { ContentCacheCoordinator } from '../features/content/cache/content-cache.coordinator';
import { DEFAULT_CONTENT_CACHE_CONFIG } from '../features/content/cache/content-cache.constants';
import { latestConversation } from '../features/content/cache/content-cache.selectors';
import { clearPreferences, fetchNotionConnection, fetchPreferences, loadPreferences, subscribeToPreferences, updatePreferences } from '../features/preferences/services/preferences.service';
import { DEFAULT_PREFERENCES, normalizePreferences, preferencesStorageKey, readPreferencesSnapshot } from '../features/preferences/services/preferences.storage';
import { installChromeStorage, MemoryStorage } from './helpers/memory-storage';

const API = 'https://api.test/api/v1';
const USER = '33333333-3333-3333-3333-333333333333';
type Call = { url: string; method: string; body: unknown };
let calls: Call[];
let responder: (call: Call) => Response;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
function sse(events: unknown[]) {
  return new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''), { status: 201 });
}

beforeEach(() => {
  calls = [];
  vi.spyOn(supabase.auth, 'getSession').mockResolvedValue({ data: { session: { access_token: 't' } }, error: null } as never);
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const call = { url, method: init.method ?? 'GET', body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined };
    calls.push(call);
    return responder(call);
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('chat API', () => {
  it('lists conversation metadata separately from messages', async () => {
    responder = () => json({ items: [{ id: 'c1', title: 'First', updated_at: '2026-01-01' }] });
    expect(await listConversations(API, 'content-1')).toEqual([{ id: 'c1', title: 'First', updated_at: '2026-01-01' }]);
    expect(calls[0]!.url).toBe(`${API}/chat/conversations?content_id=content-1`);
  });

  it('retrieves one conversation’s messages on demand', async () => {
    responder = () => json({ id: 'c1', messages: [{ id: 'm1', role: 'user', body: 'Q', created_at: 'x' }, { id: 'm2', role: 'assistant', body: 'A', created_at: 'y' }] });
    expect(await getConversationMessages(API, 'c1')).toEqual([{ role: 'user', body: 'Q' }, { role: 'assistant', body: 'A' }]);
  });

  it('streams a reply and returns the new conversation id', async () => {
    responder = () => sse([{ type: 'delta', text: 'Grounded ' }, { type: 'delta', text: 'answer' }, { type: 'done', conversation_id: 'new-conv' }]);
    const deltas: string[] = [];
    const result = await sendChatMessage(API, { contentId: 'content-1', conversationId: null, body: 'Why?' }, (text) => deltas.push(text));
    expect(result).toEqual({ answer: 'Grounded answer', conversationId: 'new-conv' });
    expect(deltas).toEqual(['Grounded ', 'answer']);
    expect(calls[0]!.body).toEqual({ conversation_id: null, body: 'Why?' });
  });

  it('fails on a stream error event', async () => {
    responder = () => sse([{ type: 'delta', text: 'Part' }, { type: 'error', message: 'The assistant could not finish this reply.' }]);
    await expect(sendChatMessage(API, { contentId: 'c', conversationId: 'c1', body: 'Q' }, () => undefined)).rejects.toThrow('could not finish');
  });
});

describe('chat local snapshot', () => {
  it('keeps recent messages locally and syncs the latest conversation from the backend', async () => {
    const coordinator = new ContentCacheCoordinator(new MemoryStorage(), DEFAULT_CONTENT_CACHE_CONFIG, () => 5);
    await coordinator.patchUserData(USER, 'youtube:abcdefghijk', [
      { op: 'appendMessages', conversationId: 'c1', title: 'Q', messages: [{ role: 'user', body: 'Q' }, { role: 'assistant', body: 'A' }] },
    ]);
    // Backend sync replaces the conversation list; messages of conversations that no longer exist are dropped.
    await coordinator.patchUserData(USER, 'youtube:abcdefghijk', [{ op: 'replace', conversations: [{ id: 'c2' }] }]);
    const userData = (await coordinator.read(USER, 'youtube:abcdefghijk')).userData!.value;
    expect(latestConversation(userData)).toEqual({ id: 'c2', messages: [] });
    expect(userData.recentMessages.c1).toBeUndefined();
  });

  it('validates suggested questions', () => {
    const set = toSuggestionSet([
      { question: 'What is the main claim?', context: 'central argument here' },
      { question: 'Which evidence supports it?', context: 'supporting data' },
      { question: 'How does it connect?', context: 'wider context' },
    ]);
    expect(isValidSuggestionSet(set)).toBe(true);
    expect(isValidSuggestionSet(set.slice(0, 2))).toBe(false);
  });
});

describe('preferences', () => {
  let local: MemoryStorage;
  beforeEach(() => {
    ({ local } = installChromeStorage());
  });
  afterEach(async () => { await clearPreferences(USER); });

  /** GET /auth/preferences returns the preference fields at the top level. */
  const preferencesResponse = (preferences: Record<string, unknown>) => json({ ...DEFAULT_PREFERENCES, ...preferences });

  it('applies backend defaults and maps a null language to auto', () => {
    expect(normalizePreferences({})).toEqual(DEFAULT_PREFERENCES);
    expect(normalizePreferences({ language: null, video_summary_type: 'quick', auto_open_youtube: 'yes' })).toMatchObject({
      language: 'auto', video_summary_type: 'quick', auto_open_youtube: true,
    });
    // "transcript" is video-only, so a webpage value of it falls back.
    expect(normalizePreferences({ video_summary_type: 'transcript', webpage_summary_type: 'transcript' })).toMatchObject({
      video_summary_type: 'transcript', webpage_summary_type: 'detailed',
    });
  });

  it('fetches from the backend after sign-in and stores a local snapshot', async () => {
    responder = () => preferencesResponse({ language: 'ar', video_summary_type: 'quick' });
    const loaded = await loadPreferences(API, USER);
    expect(loaded).toMatchObject({ source: 'backend', preferences: { language: 'ar', video_summary_type: 'quick' } });
    expect((await readPreferencesSnapshot(USER))?.preferences.language).toBe('ar');
    // Preferences are their own resource; loading them must not pull in the
    // profile or any integration.
    expect(calls.map((call) => call.url)).toEqual([`${API}/auth/preferences`]);
  });

  it('shares one in-flight request across concurrent refreshes, forced or not', async () => {
    responder = () => preferencesResponse({ language: 'fr' });
    const [first, second] = await Promise.all([
      fetchPreferences(API, USER, true),
      fetchPreferences(API, USER, true),
    ]);
    expect(first.language).toBe('fr');
    expect(second).toEqual(first);
    expect(calls).toHaveLength(1);
  });

  it('reads the Notion connection from the integrations endpoint', async () => {
    responder = () => json({ connected: true, workspace_name: 'Acme' });
    expect(await fetchNotionConnection(API, USER)).toMatchObject({ connected: true, workspace_name: 'Acme' });
    expect(calls[0]!.url).toBe(`${API}/integrations/notion`);
  });

  it('restores from the local snapshot without a request when it is fresh', async () => {
    await local.set({ [preferencesStorageKey(USER)]: { preferences: { ...DEFAULT_PREFERENCES, language: 'fr' }, syncedAt: Date.now() } });
    responder = () => { throw new Error('should not fetch'); };
    expect(await loadPreferences(API, USER)).toMatchObject({ source: 'snapshot', preferences: { language: 'fr' } });
    expect(calls).toHaveLength(0);
  });

  it('returns stale local snapshot immediately and refreshes in the background', async () => {
    await local.set({ [preferencesStorageKey(USER)]: { preferences: { ...DEFAULT_PREFERENCES, language: 'de' }, syncedAt: 1 } });
    let resolveFetch!: (value: Response) => void;
    vi.stubGlobal('fetch', vi.fn((url: string, init: RequestInit = {}) => {
      calls.push({ url, method: init.method ?? 'GET', body: undefined });
      return new Promise<Response>((resolve) => { resolveFetch = resolve; });
    }));

    const loaded = await loadPreferences(API, USER);
    expect(loaded).toMatchObject({ source: 'snapshot', preferences: { language: 'de' } });
    await vi.waitFor(() => expect(calls).toHaveLength(1));

    resolveFetch(preferencesResponse({ language: 'ja' }));
    await vi.waitFor(async () => expect((await readPreferencesSnapshot(USER))?.preferences.language).toBe('ja'));
  });

  it('falls back to the last snapshot, then to defaults, when the backend is unreachable', async () => {
    responder = () => { throw new TypeError('Failed to fetch'); };
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(await loadPreferences(API, USER)).toEqual({ source: 'defaults', preferences: DEFAULT_PREFERENCES });
    await local.set({ [preferencesStorageKey(USER)]: { preferences: { ...DEFAULT_PREFERENCES, language: 'de' }, syncedAt: 1 } });
    expect(await loadPreferences(API, USER)).toMatchObject({ source: 'snapshot', preferences: { language: 'de' } });
  });

  it('persists only changed fields through PUT /auth/preferences and notifies subscribers', async () => {
    await local.set({ [preferencesStorageKey(USER)]: { preferences: DEFAULT_PREFERENCES, syncedAt: 1 } });
    responder = (call) => json({ ...DEFAULT_PREFERENCES, ...(call.body as object) });
    const seen: string[] = [];
    const unsubscribe = subscribeToPreferences(USER, (preferences) => seen.push(preferences.language));
    const saved = await updatePreferences(API, USER, { language: 'es', video_summary_type: 'detailed' });
    unsubscribe();
    expect(calls).toEqual([{ url: `${API}/auth/preferences`, method: 'PUT', body: { language: 'es' } }]);
    expect(saved.language).toBe('es');
    expect(seen).toEqual(['es']);
  });

  it('skips the request when nothing changes', async () => {
    await local.set({ [preferencesStorageKey(USER)]: { preferences: DEFAULT_PREFERENCES, syncedAt: 1 } });
    responder = () => { throw new Error('should not fetch'); };
    await updatePreferences(API, USER, { language: 'auto' });
    expect(calls).toHaveLength(0);
  });

  it('leaves the stored preferences untouched when the update fails', async () => {
    await local.set({ [preferencesStorageKey(USER)]: { preferences: DEFAULT_PREFERENCES, syncedAt: 1 } });
    responder = () => json({ detail: 'Invalid language' }, 422);
    await expect(updatePreferences(API, USER, { language: 'ja' })).rejects.toThrow('Invalid language');
    expect((await readPreferencesSnapshot(USER))?.preferences.language).toBe('auto');
  });
});

describe('regional Arabic output languages', () => {
  it('accepts Saudi and Egyptian Arabic as valid preferences', () => {
    expect(normalizePreferences({ language: 'ar-SA' }).language).toBe('ar-SA');
    expect(normalizePreferences({ language: 'ar-EG' }).language).toBe('ar-EG');
    expect(normalizePreferences({ language: 'ar-XX' }).language).toBe('auto');
  });

  it('offers every accepted language in the dropdown, and only those', async () => {
    const { LANGUAGE_OPTIONS } = await import('../features/preferences/utils/language-options');
    const { OUTPUT_LANGUAGES } = await import('../features/preferences/services/preferences.storage');
    expect(LANGUAGE_OPTIONS.map((option) => option.value).sort()).toEqual([...OUTPUT_LANGUAGES].sort());
  });
});
