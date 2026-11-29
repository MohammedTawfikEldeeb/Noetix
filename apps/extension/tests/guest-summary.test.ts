import { beforeEach, describe, expect, it } from 'vitest';
import { installChromeStorage } from './helpers/memory-storage';
import { readGuestVideo, savedGuestSummary, saveGuestNotes, saveGuestSummary, saveGuestVideo } from '../features/video/guest/guest-video.store';
import { readGuestPdfSummary, saveGuestPdfSummary } from '../features/pdf/services/guest-pdf-summary.store';

const VIDEO = 'dQw4w9WgXcQ';
const result = {
  source_url: `https://www.youtube.com/watch?v=${VIDEO}`,
  title: 'Video',
  language: 'en',
  transcript: [{ text: 'Hello', start_seconds: 0 }],
};

describe('the guest keeps their one free summary', () => {
  beforeEach(() => { installChromeStorage(); });

  it('returns the saved video summary, so the panel does not ask the API for a second one', async () => {
    await saveGuestVideo(VIDEO, result);
    expect(await savedGuestSummary(VIDEO)).toBeNull();
    await saveGuestSummary('## My summary');
    expect(await savedGuestSummary(VIDEO)).toBe('## My summary');
  });

  it('never hands one video\'s summary to another video', async () => {
    await saveGuestVideo(VIDEO, result);
    await saveGuestSummary('## My summary');
    expect(await savedGuestSummary('abcdefghijk')).toBeNull();
    expect(await savedGuestSummary(undefined)).toBeNull();
  });

  it('keeps the summary and notes when the same video\'s transcript is saved again', async () => {
    await saveGuestVideo(VIDEO, result);
    await saveGuestSummary('## My summary');
    await saveGuestNotes(VIDEO, [{ id: 'local-1', body: 'note', start_seconds: 1, source_text: null, instruction: null, created_at: '2026-11-29T00:00:00Z' }]);
    await saveGuestVideo(VIDEO, { ...result, title: 'Refreshed title' });
    const { pending } = await readGuestVideo();
    expect(pending?.title).toBe('Refreshed title');
    expect(pending?.summary).toBe('## My summary');
    expect(pending?.notes).toHaveLength(1);
  });

  it('brings a PDF summary back after the panel is closed', async () => {
    expect(await readGuestPdfSummary('sha-a')).toBeNull();
    await saveGuestPdfSummary('sha-a', { summary: '## PDF summary' });
    expect((await readGuestPdfSummary('sha-a'))?.summary).toBe('## PDF summary');
    expect(await readGuestPdfSummary('sha-b')).toBeNull();
  });

  it('keeps a summary of a selected PDF passage too', async () => {
    await saveGuestPdfSummary('sha-a', { selection: { id: 'local-summary-1', selected_text: 'A passage', text: 'Short version' } });
    expect((await readGuestPdfSummary('sha-a'))?.selectionSummaries).toEqual([{ id: 'local-summary-1', selected_text: 'A passage', text: 'Short version' }]);
  });
});
