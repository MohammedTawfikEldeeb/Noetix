import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { supabase } from '../features/auth/services/auth.service';
import { ContentCacheCoordinator } from '../features/content/cache/content-cache.coordinator';
import { DEFAULT_CONTENT_CACHE_CONFIG, GUEST_CACHE_USER_ID } from '../features/content/cache/content-cache.constants';
import { CONTENT_CACHE_MESSAGES } from '../features/content/cache/content-cache.messages';
import { buildCachedSummary } from '../features/summaries/cache/summary-cache';
import { transcriptFingerprint } from '../features/transcripts/utils/transcript.utils';
import { cachedVideoSummary, videoResourceKey } from '../features/video/cache/video-cache';
import { importGuestPageData } from '../features/webpage/guest/guest-page.migration';
import { GuestPageStore } from '../features/webpage/guest/guest-page.store';
import { createRuntimeRouter } from '../infrastructure/messaging/runtime-messaging';
import { MemoryStorage } from './helpers/memory-storage';

const USER = '44444444-4444-4444-4444-444444444444';
const VIDEO = videoResourceKey('kspZP5BgkEU');
const segments = [{ text: 'Hello', start_seconds: 0 }, { text: 'World', start_seconds: 4 }];
const fingerprint = transcriptFingerprint(segments);

function setup() {
  const storage = new MemoryStorage();
  const coordinator = new ContentCacheCoordinator(storage, DEFAULT_CONTENT_CACHE_CONFIG, () => 1_000);
  return { storage, coordinator };
}

async function cacheAsGuest(coordinator: ContentCacheCoordinator) {
  await coordinator.patchArtifacts(GUEST_CACHE_USER_ID, VIDEO, [
    { op: 'setMetadata', metadata: { title: 'Guest video' } },
    { op: 'setTranscript', transcript: { language: 'en', segments } },
    { op: 'putSummary', summary: buildCachedSummary({ summaryType: 'detailed', language: 'auto', sourceVersion: fingerprint, text: 'Guest summary' }) },
    { op: 'setSuggestions', language: 'auto', items: [{ question: 'Why?', context: 'the main idea', icon: 'idea' }] },
  ]);
}

describe('guest cache', () => {
  it('caches transcript, summary and suggestions on the device while signed out', async () => {
    const { coordinator } = setup();
    await cacheAsGuest(coordinator);
    const artifacts = (await coordinator.read(GUEST_CACHE_USER_ID, VIDEO)).artifacts!.value;
    expect(artifacts.transcript?.segments).toHaveLength(2);
    expect(cachedVideoSummary(artifacts, { summaryType: 'detailed', language: 'auto' })).toBe('Guest summary');
    expect(artifacts.suggestions.auto).toHaveLength(1);
  });

  it('moves everything into the account on sign-in, so nothing is requested again', async () => {
    const { coordinator } = setup();
    await cacheAsGuest(coordinator);
    expect(await coordinator.adoptGuest(USER)).toEqual({ adopted: 1 });
    const artifacts = (await coordinator.read(USER, VIDEO)).artifacts!.value;
    expect(artifacts.metadata.title).toBe('Guest video');
    expect(artifacts.transcript?.segments).toHaveLength(2);
    expect(cachedVideoSummary(artifacts, { summaryType: 'detailed', language: 'auto' })).toBe('Guest summary');
    expect(artifacts.suggestions.auto).toHaveLength(1);
    expect((await coordinator.read(GUEST_CACHE_USER_ID, VIDEO)).artifacts).toBeNull();
  });

  it('is idempotent', async () => {
    const { coordinator } = setup();
    await cacheAsGuest(coordinator);
    await coordinator.adoptGuest(USER);
    expect(await coordinator.adoptGuest(USER)).toEqual({ adopted: 0 });
    expect((await coordinator.read(USER, VIDEO)).artifacts).not.toBeNull();
  });

  it('never overwrites what the account already has', async () => {
    const { coordinator } = setup();
    await cacheAsGuest(coordinator);
    await coordinator.patchArtifacts(USER, VIDEO, [
      { op: 'setMetadata', metadata: { contentId: 'content-1', title: 'Account title' } },
      { op: 'setTranscript', transcript: { language: 'en', segments } },
      { op: 'putSummary', summary: buildCachedSummary({ summaryType: 'detailed', language: 'auto', sourceVersion: fingerprint, text: 'Account summary' }) },
    ]);
    await coordinator.adoptGuest(USER);
    const artifacts = (await coordinator.read(USER, VIDEO)).artifacts!.value;
    expect(artifacts.metadata).toMatchObject({ contentId: 'content-1', title: 'Account title' });
    expect(cachedVideoSummary(artifacts, { summaryType: 'detailed', language: 'auto' })).toBe('Account summary');
    expect(artifacts.suggestions.auto).toHaveLength(1); // only the missing piece was added
  });

  it('drops guest summaries made from a different transcript than the account’s', async () => {
    const { coordinator } = setup();
    await cacheAsGuest(coordinator);
    await coordinator.patchArtifacts(USER, VIDEO, [{ op: 'setTranscript', transcript: { language: 'en', segments: [{ text: 'Different', start_seconds: 0 }] } }]);
    await coordinator.adoptGuest(USER);
    const artifacts = (await coordinator.read(USER, VIDEO)).artifacts!.value;
    expect(cachedVideoSummary(artifacts, { summaryType: 'detailed', language: 'auto' })).toBe('');
  });

  it('carries "already asked" markers over and leaves other accounts alone', async () => {
    const { coordinator, storage } = setup();
    storage.data['noetixAskedChatQuestions.v2.guest.kspZP5BgkEU'] = ['why'];
    storage.data[`noetixAskedChatQuestions.v2.${encodeURIComponent(USER)}.kspZP5BgkEU`] = ['how'];
    await coordinator.adoptGuest(USER);
    expect(storage.data['noetixAskedChatQuestions.v2.guest.kspZP5BgkEU']).toBeUndefined();
    expect((storage.data[`noetixAskedChatQuestions.v2.${encodeURIComponent(USER)}.kspZP5BgkEU`] as string[]).sort()).toEqual(['how', 'why']);
  });

  it('is not removed by another user signing out, and cannot be adopted into itself', async () => {
    const { coordinator } = setup();
    await cacheAsGuest(coordinator);
    await coordinator.removeUser(USER);
    expect((await coordinator.read(GUEST_CACHE_USER_ID, VIDEO)).artifacts).not.toBeNull();
    await expect(coordinator.adoptGuest(GUEST_CACHE_USER_ID)).rejects.toThrow(/guest scope/);
  });

  it('is reachable through the message router and validates its payload', async () => {
    const { coordinator } = setup();
    await cacheAsGuest(coordinator);
    const router = createRuntimeRouter(coordinator.handlers());
    const respond = (payload: unknown) => new Promise((resolve) => { router({ type: CONTENT_CACHE_MESSAGES.adoptGuest, payload }, {} as chrome.runtime.MessageSender, resolve); });
    expect(await respond({})).toMatchObject({ ok: false });
    expect(await respond({ userId: USER })).toEqual({ ok: true, data: { adopted: 1 } });
  });
});

describe('guest webpage data import', () => {
  const API = 'https://api.test/api/v1';
  const page = { pageId: 'page-1', url: 'https://example.com/a', title: 'A' };
  let calls: Array<{ url: string; method: string; body: unknown }>;
  let failNotes: boolean;
  let store: GuestPageStore;

  beforeEach(async () => {
    calls = [];
    failNotes = false;
    store = new GuestPageStore(new MemoryStorage());
    const router = createRuntimeRouter(store.handlers());
    // Route the client's runtime messages straight into the background store.
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        lastError: undefined,
        sendMessage: (message: unknown, callback: (response: unknown) => void) => { router(message, {} as chrome.runtime.MessageSender, callback); },
      },
    };
    vi.spyOn(supabase.auth, 'getSession').mockResolvedValue({ data: { session: { access_token: 't' } }, error: null } as never);
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
      calls.push({ url, method: init.method ?? 'GET', body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined });
      if (url.endsWith('/notes') && failNotes) return new Response(JSON.stringify({ detail: 'down' }), { status: 503 });
      return new Response(JSON.stringify({ id: 'server-id', body: 'b', selected_text: 'x', color: 'blue', anchor_data: null }), { status: 201 });
    }));
    await store.mutate(page.pageId, page, { op: 'addHighlight', highlight: { id: 'local-h1', selected_text: 'quote', color: 'pink', anchor_data: { exact: 'quote', prefix: '', suffix: '' } } });
    await store.mutate(page.pageId, page, { op: 'addNote', note: { id: 'local-n1', body: 'my note', source_text: 'quote' } });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('uploads guest highlights and notes, then clears them from the device', async () => {
    expect(await importGuestPageData(API, 'content-1', page)).toEqual({ imported: 2, failed: 0 });
    expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([
      `POST ${API}/content/content-1/highlights`,
      `POST ${API}/content/content-1/notes`,
    ]);
    expect(calls[1]!.body).toMatchObject({ body: 'my note', source_text: 'quote' });
    const left = await store.read(page.pageId);
    expect(left?.highlights).toEqual([]);
    expect(left?.notes).toEqual([]);
  });

  it('keeps whatever failed on the device for the next attempt', async () => {
    failNotes = true;
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(await importGuestPageData(API, 'content-1', page)).toEqual({ imported: 1, failed: 1 });
    const left = await store.read(page.pageId);
    expect(left?.highlights).toEqual([]);
    expect(left?.notes.map((note) => note.id)).toEqual(['local-n1']);
  });

  it('does nothing when there is no guest data', async () => {
    expect(await importGuestPageData(API, 'content-1', { ...page, pageId: 'other' })).toEqual({ imported: 0, failed: 0 });
    expect(calls).toHaveLength(0);
  });
});
