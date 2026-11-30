import { describe, expect, it } from 'vitest';
import { ContentCacheCoordinator } from '../features/content/cache/content-cache.coordinator';
import { DEFAULT_CONTENT_CACHE_CONFIG } from '../features/content/cache/content-cache.constants';
import { buildCachedSummary } from '../features/summaries/cache/summary-cache';
import {
  cachedPageSummary,
  cachedSelectionSummaries,
  isCachedPageCurrent,
  webpageContentHash,
  webpageIdentity,
  webpageResourceKey,
} from '../features/webpage/cache/webpage-cache';
import { canonicalUrl } from '../shared/utils/url';
import { MemoryStorage } from './helpers/memory-storage';

const USER = 'user-1';

describe('webpage identity', () => {
  it('normalizes URLs: fragment, tracking params, host case, duplicate slashes', () => {
    expect(canonicalUrl('https://Example.COM.//a//b?utm_source=x&id=7&fbclid=1#section')).toBe('https://example.com/a/b?id=7');
  });

  it('derives a stable page id from the canonical URL', async () => {
    const a = await webpageIdentity('https://example.com/post?utm_medium=mail#top');
    const b = await webpageIdentity('https://EXAMPLE.com/post');
    expect(a).toEqual(b);
    expect(a.pageId).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('webpage cache', () => {
  async function seeded(text = 'Original article text') {
    const coordinator = new ContentCacheCoordinator(new MemoryStorage(), DEFAULT_CONTENT_CACHE_CONFIG, () => 1_000);
    const { url, pageId } = await webpageIdentity('https://example.com/post');
    const contentHash = await webpageContentHash(text);
    const key = webpageResourceKey(pageId);
    await coordinator.patchArtifacts(USER, key, [
      { op: 'setMetadata', metadata: { contentId: 'content-1', title: 'Post' } },
      { op: 'setWebpage', webpage: { url, pageId, text, contentHash } },
      { op: 'putSummary', summary: buildCachedSummary({ summaryType: 'detailed', language: 'en', sourceVersion: contentHash, text: 'Page summary' }) },
      { op: 'setSelectionSummaries', language: 'en', items: [{ id: 's1', selected_text: 'Original', text: 'Selection summary' }] },
    ]);
    return { coordinator, key, url, pageId, contentHash };
  }

  it('hits when the extracted text is unchanged', async () => {
    const { coordinator, key, contentHash } = await seeded();
    const artifacts = (await coordinator.read(USER, key)).artifacts!.value;
    expect(isCachedPageCurrent(artifacts, contentHash)).toBe(true);
    expect(cachedPageSummary(artifacts, { summaryType: 'detailed', language: 'en' })).toBe('Page summary');
    expect(cachedSelectionSummaries(artifacts, 'en')).toHaveLength(1);
  });

  it('misses for another language or summary type', async () => {
    const { coordinator, key } = await seeded();
    const artifacts = (await coordinator.read(USER, key)).artifacts!.value;
    expect(cachedPageSummary(artifacts, { summaryType: 'quick', language: 'en' })).toBe('');
    expect(cachedPageSummary(artifacts, { summaryType: 'detailed', language: 'ar' })).toBe('');
    expect(cachedSelectionSummaries(artifacts, 'ar')).toEqual([]);
  });

  it('keeps the page summary when the content hash changes slightly', async () => {
    const { coordinator, key, url, pageId } = await seeded();
    const newHash = await webpageContentHash('Updated article text');
    expect(isCachedPageCurrent((await coordinator.read(USER, key)).artifacts!.value, newHash)).toBe(false);
    await coordinator.patchArtifacts(USER, key, [{ op: 'setWebpage', webpage: { url, pageId, text: 'Updated article text', contentHash: newHash } }]);
    const artifacts = (await coordinator.read(USER, key)).artifacts!.value;
    expect(cachedPageSummary(artifacts, { summaryType: 'detailed', language: 'en' })).toBe('Page summary');
    expect(cachedSelectionSummaries(artifacts, 'en')).toHaveLength(1);
  });

  it('expires after the artifact TTL', async () => {
    const storage = new MemoryStorage();
    let now = 1_000;
    const coordinator = new ContentCacheCoordinator(storage, DEFAULT_CONTENT_CACHE_CONFIG, () => now);
    await coordinator.patchArtifacts(USER, 'webpage:p1', [{ op: 'setMetadata', metadata: { title: 'P' } }]);
    now += DEFAULT_CONTENT_CACHE_CONFIG.policies.artifacts.ttlMs! + 1;
    expect((await coordinator.read(USER, 'webpage:p1')).artifacts).toBeNull();
  });

  it('treats a page with no backend content id as not current', async () => {
    const hash = await webpageContentHash('text');
    expect(isCachedPageCurrent(null, hash)).toBe(false);
  });
});
