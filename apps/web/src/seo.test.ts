import { describe, expect, it } from 'vitest';
import { FEATURES } from './landing/features';
import { PAGE_ADDRESSES, PUBLIC_PAGES, isPrivatePath, pageMeta, renderHead, renderSitemap } from './seo';

describe('page metadata', () => {
  it('gives every public page its own title, description and canonical address', () => {
    const metas = PUBLIC_PAGES.map((page) => pageMeta(page.path));
    for (const key of ['title', 'description', 'canonical'] as const) {
      expect(new Set(metas.map((meta) => meta[key])).size).toBe(PUBLIC_PAGES.length);
    }
    expect(pageMeta('/pricing/').canonical).toBe('https://noetixhub.com/pricing');
  });

  it('covers every feature page', () => {
    for (const feature of FEATURES) expect(pageMeta(feature.path).canonical).toBe(`https://noetixhub.com${feature.path}`);
  });

  it('keeps private and unknown pages out of search', () => {
    for (const path of ['/login', '/library', '/library/youtube/abc', '/account/billing', '/nope']) {
      const head = renderHead(pageMeta(path));
      expect(head).toContain('content="noindex, nofollow"');
      expect(head).not.toContain('rel="canonical"');
    }
  });

  it('does not treat a lookalike path as private', () => {
    expect(isPrivatePath('/library-guide')).toBe(false);
    expect(isPrivatePath('/account/preferences')).toBe(true);
  });

  it('escapes text written into the page', () => {
    expect(renderHead(pageMeta('/'))).toContain('Summarizer &amp; Notes');
  });

  it('lists exactly the public pages in every language in the sitemap', () => {
    const listed = [...renderSitemap().matchAll(/<loc>(.+?)<\/loc>/g)].map((match) => match[1]);
    expect(listed).toEqual(PAGE_ADDRESSES.map((address) => pageMeta(address).canonical));
    expect(PAGE_ADDRESSES).toContain('/ar/pricing');
  });
});
