import { describe, expect, it } from 'vitest';
import { redactLibraryIds, redactProperties } from './analytics-redact';

describe('analytics never learns which library item was opened', () => {
  it('hides the item in library addresses and leaves other pages alone', () => {
    expect(redactLibraryIds('https://noetixhub.com/library/youtube/dQw4w9WgXcQ?t=1')).toBe('https://noetixhub.com/library/youtube/_?t=1');
    expect(redactLibraryIds('/library/pdf/853cb6d67d08')).toBe('/library/pdf/_');
    expect(redactLibraryIds('/library/webpage/abc#notes')).toBe('/library/webpage/_#notes');
    expect(redactLibraryIds('/pricing')).toBe('/pricing');
  });

  it('applies to every text property and keeps the rest', () => {
    expect(redactProperties({ $current_url: '/library/pdf/abc', $pathname: '/library/pdf/abc', count: 2 }))
      .toEqual({ $current_url: '/library/pdf/_', $pathname: '/library/pdf/_', count: 2 });
  });
});
