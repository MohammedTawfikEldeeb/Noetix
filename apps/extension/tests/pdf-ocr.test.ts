import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mergeScans, readScans } from '../features/pdf/services/pdf-ocr';
import { isScannedPage } from '../features/pdf/utils/pdf-text';

const store: Record<string, unknown> = {};

beforeEach(() => {
  for (const key of Object.keys(store)) delete store[key];
  vi.stubGlobal('chrome', { storage: { local: {
    get: async (key: string) => ({ [key]: store[key] }),
    set: async (items: Record<string, unknown>) => { Object.assign(store, items); },
  } } });
});

const run = (read: (image: string) => Promise<string>) => readScans({
  sha: 'a', numbers: [1, 2, 3], render: async (number) => String(number), read, onProgress: () => undefined, cancelled: () => false,
});

describe('scanned pages', () => {
  it('calls a page scanned only when it has a picture and next to no text', () => {
    expect(isScannedPage('12', true)).toBe(true);
    expect(isScannedPage('', false)).toBe(false);
    expect(isScannedPage('A page with a figure and a real paragraph of text.', true)).toBe(false);
  });

  it('keeps what was read after a failure and never reads it again', async () => {
    const first = await run(async (image) => { if (image === '2') throw new Error('limit'); return `page ${image}`; });
    expect(first.error).toBeInstanceOf(Error);
    const read = vi.fn(async (image: string) => `page ${image}`);
    const second = await run(read);
    expect(read.mock.calls.map(([image]) => image)).toEqual(['2']);
    expect(mergeScans(['', '', ''], second.scans)).toEqual(['page 1', 'page 2', 'page 3']);
  });
});
