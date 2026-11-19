import { describe, expect, it } from 'vitest';
import { ContentCacheCoordinator } from '../features/content/cache/content-cache.coordinator';
import {
  CONTENT_CACHE_INDEX_KEY,
  CONTENT_CACHE_KEY_PREFIX,
  CONTENT_CACHE_MIGRATION_LOCK_KEY,
  DEFAULT_CONTENT_CACHE_CONFIG,
  LEGACY_V1_KEY,
  LEGACY_V2_INDEX_KEY,
  LEGACY_V2_PREFIX,
} from '../features/content/cache/content-cache.constants';
import { CONTENT_CACHE_MESSAGES } from '../features/content/cache/content-cache.messages';
import { MAX_RECENT_MESSAGES } from '../features/content/cache/content-cache.patches';
import type { ContentArtifacts, ContentUserData } from '../features/content/cache/content-cache.types';
import { buildCachedSummary, selectCachedSummary, SUMMARY_GENERATION_VERSION } from '../features/summaries/cache/summary-cache';
import { transcriptFingerprint } from '../features/transcripts/utils/transcript.utils';
import { cachedVideoSummary, videoResourceKey } from '../features/video/cache/video-cache';
import { MemoryStorage } from './helpers/memory-storage';

const USER = '11111111-1111-1111-1111-111111111111';
const OTHER = '22222222-2222-2222-2222-222222222222';
const VIDEO = videoResourceKey('dQw4w9WgXcQ');
const segments = [{ text: 'Hello', start_seconds: 0 }, { text: 'World', start_seconds: 5 }];

function setup(initial: Record<string, unknown> = {}) {
  const storage = new MemoryStorage(initial);
  let now = 10_000_000;
  const coordinator = new ContentCacheCoordinator(storage, DEFAULT_CONTENT_CACHE_CONFIG, () => now);
  return { storage, coordinator, advance: (ms: number) => { now += ms; } };
}

describe('ContentCacheCoordinator', () => {
  it('reads a miss as null for both kinds', async () => {
    const { coordinator } = setup();
    expect(await coordinator.read(USER, VIDEO)).toEqual({ artifacts: null, userData: null });
  });

  it('applies concurrent patches to one entry without losing updates', async () => {
    const { coordinator } = setup();
    const summary = buildCachedSummary({ summaryType: 'detailed', language: 'en', sourceVersion: transcriptFingerprint(segments), text: 'S' });
    // Previously the UI read the snapshot, modified it, and wrote it back in a
    // second message — concurrent flows overwrote each other. Patches are applied
    // inside the background queue, so every one of these survives.
    await Promise.all([
      coordinator.patchArtifacts(USER, VIDEO, [{ op: 'setMetadata', metadata: { contentId: 'c1', title: 'Video' } }]),
      coordinator.patchArtifacts(USER, VIDEO, [{ op: 'setTranscript', transcript: { language: 'en', segments } }]),
      coordinator.patchArtifacts(USER, VIDEO, [{ op: 'putSummary', summary }]),
      coordinator.patchArtifacts(USER, VIDEO, [{ op: 'setSuggestions', language: 'en', items: [{ question: 'Why?', context: 'the main idea', icon: 'idea' }] }]),
    ]);
    const artifacts = (await coordinator.read(USER, VIDEO)).artifacts!.value;
    expect(artifacts.metadata).toMatchObject({ contentId: 'c1', title: 'Video' });
    expect(artifacts.transcript?.segments).toHaveLength(2);
    expect(cachedVideoSummary(artifacts, { summaryType: 'detailed', language: 'en' })).toBe('S');
    expect(artifacts.suggestions.en).toHaveLength(1);
  });

  it('invalidates summaries when the transcript changes', async () => {
    const { coordinator } = setup();
    await coordinator.patchArtifacts(USER, VIDEO, [
      { op: 'setTranscript', transcript: { language: 'en', segments } },
      { op: 'putSummary', summary: buildCachedSummary({ summaryType: 'detailed', language: 'en', sourceVersion: transcriptFingerprint(segments), text: 'old' }) },
    ]);
    const changed = [...segments, { text: 'More', start_seconds: 9 }];
    await coordinator.patchArtifacts(USER, VIDEO, [{ op: 'setTranscript', transcript: { language: 'en', segments: changed } }]);
    const artifacts = (await coordinator.read(USER, VIDEO)).artifacts!.value;
    expect(cachedVideoSummary(artifacts, { summaryType: 'detailed', language: 'en' })).toBe('');
  });

  it('keeps user-data mirrors separate from artifacts and trims recent messages', async () => {
    const { coordinator } = setup();
    const messages = Array.from({ length: 60 }, (_, i) => ({ role: i % 2 ? 'assistant' as const : 'user' as const, body: `m${i}` }));
    await coordinator.patchUserData(USER, VIDEO, [
      { op: 'replace', contentId: 'c1', notes: [{ id: 'n1', body: 'note', start_seconds: 12 }], conversations: [{ id: 'conv1' }] },
      { op: 'setMessages', conversationId: 'conv1', messages },
      { op: 'appendMessages', conversationId: 'conv1', messages: [{ role: 'user', body: 'latest' }] },
    ]);
    const userData = (await coordinator.read(USER, VIDEO)).userData!.value;
    expect(userData.notes[0]).toMatchObject({ id: 'n1', start_seconds: 12 });
    expect(userData.recentMessages.conv1).toHaveLength(MAX_RECENT_MESSAGES);
    expect(userData.recentMessages.conv1!.at(-1)!.body).toBe('latest');
    expect((await coordinator.read(USER, VIDEO)).artifacts).toBeNull();
  });

  it('marks user-data mirrors stale immediately so callers always revalidate with the backend', async () => {
    const { coordinator, advance } = setup();
    await coordinator.patchUserData(USER, VIDEO, [{ op: 'replace', notes: [] }]);
    advance(1);
    expect((await coordinator.read(USER, VIDEO)).userData?.stale).toBe(true);
  });

  it('isolates users: one user cannot read or remove another user’s cache', async () => {
    const { coordinator, storage } = setup();
    await coordinator.patchUserData(USER, VIDEO, [{ op: 'replace', notes: [{ id: 'n1', body: 'mine' }] }]);
    await coordinator.patchUserData(OTHER, VIDEO, [{ op: 'replace', notes: [{ id: 'n2', body: 'theirs' }] }]);
    storage.data[`noetixAskedChatQuestions.v2.${encodeURIComponent(USER)}.dQw4w9WgXcQ`] = ['why'];
    expect((await coordinator.read(OTHER, VIDEO)).userData!.value.notes[0]!.body).toBe('theirs');
    await coordinator.removeUser(USER);
    expect((await coordinator.read(USER, VIDEO)).userData).toBeNull();
    expect((await coordinator.read(OTHER, VIDEO)).userData!.value.notes[0]!.body).toBe('theirs');
    expect(storage.keys('noetixAskedChatQuestions')).toEqual([]);
  });

  it('finds mirrored highlights for a webpage', async () => {
    const { coordinator } = setup();
    await coordinator.patchUserData(USER, 'webpage:page123', [{ op: 'replace', highlights: [{ id: 'h1', selected_text: 'quote', color: 'green', anchor_data: { exact: 'quote', prefix: '', suffix: '' } }] }]);
    expect(await coordinator.findPageHighlights('page123')).toHaveLength(1);
    expect(await coordinator.findPageHighlights('missing')).toEqual([]);
  });

  describe('message handlers', () => {
    it('validates payloads and rejects malformed requests', async () => {
      const handlers = setup().coordinator.handlers();
      const sender = {} as chrome.runtime.MessageSender;
      await expect(handlers[CONTENT_CACHE_MESSAGES.read]!({ userId: USER, resourceKey: 'not-a-key' }, sender)).rejects.toThrow(/resourceKey/);
      await expect(handlers[CONTENT_CACHE_MESSAGES.patchArtifacts]!({ userId: USER, resourceKey: VIDEO, patches: [{ op: 'dropTables' }] }, sender)).rejects.toThrow(/Invalid artifact patches/);
      await expect(handlers[CONTENT_CACHE_MESSAGES.patchUserData]!({ userId: USER, resourceKey: VIDEO, patches: [] }, sender)).rejects.toThrow(/Invalid user-data patches/);
      await expect(handlers[CONTENT_CACHE_MESSAGES.removeUser]!({}, sender)).rejects.toThrow(/userId/);
    });

    it('serves valid requests', async () => {
      const handlers = setup().coordinator.handlers();
      const sender = {} as chrome.runtime.MessageSender;
      await handlers[CONTENT_CACHE_MESSAGES.patchArtifacts]!({ userId: USER, resourceKey: VIDEO, patches: [{ op: 'setMetadata', metadata: { title: 'T' } }] }, sender);
      const read = await handlers[CONTENT_CACHE_MESSAGES.read]!({ userId: USER, resourceKey: VIDEO }, sender) as { artifacts: { value: ContentArtifacts } };
      expect(read.artifacts.value.metadata.title).toBe('T');
    });
  });
});

describe('summary cache validity', () => {
  const artifacts = { summaries: {} as ContentArtifacts['summaries'] };
  const stored = buildCachedSummary({ summaryType: 'quick', language: 'ar', sourceVersion: 'v1', text: 'ملخص' });
  artifacts.summaries['page:quick:ar'] = stored;

  it('matches only the same type, language, source version and generation', () => {
    expect(selectCachedSummary(artifacts, { summaryType: 'quick', language: 'ar', sourceVersion: 'v1' })).toBe('ملخص');
    expect(selectCachedSummary(artifacts, { summaryType: 'detailed', language: 'ar', sourceVersion: 'v1' })).toBeNull();
    expect(selectCachedSummary(artifacts, { summaryType: 'quick', language: 'en', sourceVersion: 'v1' })).toBeNull();
    expect(selectCachedSummary(artifacts, { summaryType: 'quick', language: 'ar', sourceVersion: 'v2' })).toBeNull();
    artifacts.summaries['page:quick:ar'] = { ...stored, generationVersion: SUMMARY_GENERATION_VERSION - 1 };
    expect(selectCachedSummary(artifacts, { summaryType: 'quick', language: 'ar', sourceVersion: 'v1' })).toBeNull();
  });
});

describe('legacy cache migration', () => {
  const legacySnapshot = (videoId: string, extra: Record<string, unknown> = {}) => ({
    videoId,
    contentId: 'content-1',
    title: 'Legacy video',
    transcript: segments,
    transcriptLanguage: 'en',
    summaries: { 'detailed:auto': { text: 'Legacy summary', savedAt: 1 } },
    notes: [{ id: 'n1', body: 'Legacy note', start_seconds: 30 }],
    highlights: [],
    conversations: [{ id: 'conv1', title: 'Chat' }],
    chatHistories: { conv1: [{ role: 'user', body: 'Hi' }, { role: 'assistant', body: 'Hello' }] },
    suggestions: { en: [{ question: 'What is it?', context: 'the main topic', icon: 'idea' }] },
    updatedAt: 9_000_000,
    lastAccessedAt: 9_500_000,
    ...extra,
  });

  const v2State = () => {
    const storageKey = `${LEGACY_V2_PREFIX}${encodeURIComponent(USER)}.dQw4w9WgXcQ`;
    return {
      [LEGACY_V2_INDEX_KEY]: { version: 2, items: { [`${USER}:dQw4w9WgXcQ`]: { userId: USER, videoId: 'dQw4w9WgXcQ', storageKey } }, totalBytes: 0, updatedAt: 0 },
      [storageKey]: legacySnapshot('dQw4w9WgXcQ'),
      // An unindexed v2 snapshot leaked by the old eviction bug.
      [`${LEGACY_V2_PREFIX}orphan.xxxxxxxxxxx`]: legacySnapshot('xxxxxxxxxxx'),
    };
  };

  it('migrates v2 snapshots into artifacts and user-data mirrors, then removes legacy keys', async () => {
    const { coordinator, storage } = setup(v2State());
    const read = await coordinator.read(USER, VIDEO);
    const artifacts = read.artifacts!.value;
    const userData = read.userData!.value as ContentUserData;
    expect(artifacts.metadata).toMatchObject({ contentId: 'content-1', title: 'Legacy video' });
    expect(cachedVideoSummary(artifacts, { summaryType: 'detailed', language: 'auto' })).toBe('Legacy summary');
    expect(artifacts.suggestions.en).toHaveLength(1);
    expect(userData.notes[0]).toMatchObject({ id: 'n1', start_seconds: 30 });
    expect(userData.recentMessages.conv1).toHaveLength(2);
    expect(storage.keys('noetix.videoCache')).toEqual([]);
    expect(storage.data[CONTENT_CACHE_MIGRATION_LOCK_KEY]).toBeUndefined();
  });

  it('migrates the v1 monolithic cache including webpage snapshots', async () => {
    const webpage = { url: 'https://example.com/a', pageId: 'pageabc', text: 'Page text', summary: 'Page summary', summaryLanguage: 'en', summaryType: 'quick', selectionSummaries: [] };
    const { coordinator, storage } = setup({
      [LEGACY_V1_KEY]: {
        [`${encodeURIComponent(USER)}:dQw4w9WgXcQ`]: legacySnapshot('dQw4w9WgXcQ'),
        [`${encodeURIComponent(USER)}:pageabc`]: legacySnapshot('pageabc', { webpage, transcript: [], summaries: {}, highlights: [{ id: 'h1', selected_text: 'Page', color: 'pink', anchor_data: { exact: 'Page', prefix: '', suffix: ' text' } }] }),
      },
    });
    const page = await coordinator.read(USER, 'webpage:pageabc');
    expect(page.artifacts!.value.webpage).toMatchObject({ pageId: 'pageabc', text: 'Page text' });
    expect(page.artifacts!.value.summaries['page:quick:en']?.text).toBe('Page summary');
    expect(page.userData!.value.highlights[0]).toMatchObject({ id: 'h1', color: 'pink' });
    expect(storage.data[LEGACY_V1_KEY]).toBeUndefined();
  });

  it('is idempotent and keeps newer v3 data over older legacy copies', async () => {
    const { coordinator, storage } = setup(v2State());
    await coordinator.patchArtifacts(USER, VIDEO, [{ op: 'setMetadata', metadata: { title: 'Newer title' } }]);
    // Re-introduce the legacy data (e.g. restored by sync) and run a fresh worker.
    Object.assign(storage.data, v2State());
    const second = new ContentCacheCoordinator(storage, DEFAULT_CONTENT_CACHE_CONFIG, () => 10_000_000);
    expect((await second.read(USER, VIDEO)).artifacts!.value.metadata.title).toBe('Newer title');
    expect(storage.keys('noetix.videoCache')).toEqual([]);
  });

  it('keeps legacy data when writing the new format fails, and succeeds on retry', async () => {
    const storage = new MemoryStorage(v2State());
    storage.failure = new Error('IO error');
    // Fail every write of migrated entries; the lock and other keys still work.
    storage.failWhen = (items) => Object.keys(items).some((key) => key.startsWith(`${CONTENT_CACHE_KEY_PREFIX}artifacts.`));
    const first = new ContentCacheCoordinator(storage, DEFAULT_CONTENT_CACHE_CONFIG, () => 10_000_000);
    // The cache stays usable for reads even though migration failed.
    expect((await first.read(USER, VIDEO)).artifacts).toBeNull();
    expect(storage.data[LEGACY_V2_INDEX_KEY]).toBeDefined();
    expect(storage.keys(LEGACY_V2_PREFIX).length).toBe(2);
    expect(storage.data[CONTENT_CACHE_MIGRATION_LOCK_KEY]).toBeUndefined();

    storage.failWhen = null;
    const retry = new ContentCacheCoordinator(storage, DEFAULT_CONTENT_CACHE_CONFIG, () => 10_000_000);
    expect((await retry.read(USER, VIDEO)).artifacts).not.toBeNull();
    expect(storage.keys('noetix.videoCache')).toEqual([]);
  });

  it('does not run while another migration holds a fresh lock', async () => {
    const { coordinator, storage } = setup({ ...v2State(), [CONTENT_CACHE_MIGRATION_LOCK_KEY]: { startedAt: 10_000_000 - 1_000 } });
    expect((await coordinator.read(USER, VIDEO)).artifacts).toBeNull();
    expect(storage.data[LEGACY_V2_INDEX_KEY]).toBeDefined();
  });

  it('cleans orphaned v3 keys during maintenance', async () => {
    const { coordinator, storage } = setup({ [`${CONTENT_CACHE_KEY_PREFIX}artifacts.leaked.key`]: {} });
    await coordinator.patchArtifacts(USER, VIDEO, [{ op: 'setMetadata', metadata: { title: 'T' } }]);
    expect((await coordinator.maintenance()).orphansRemoved).toBe(1);
    expect(storage.data[CONTENT_CACHE_INDEX_KEY]).toBeDefined();
  });
});
