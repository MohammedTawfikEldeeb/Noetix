import { beforeEach, describe, expect, it, vi } from 'vitest';

const fetched: Array<{ path: string; init: RequestInit }> = [];

vi.mock('../features/auth/services/auth.service', () => ({
  async authenticatedFetch(_apiBase: string, path: string, init: RequestInit) {
    fetched.push({ path, init });
    return new Response(null, { status: 204 });
  },
}));

import { beginExportGesture, runExport } from '../features/exports/services/export.service';
import { buildExportPlan, type ExportData } from '../features/exports/services/export-plan';

const data: ExportData = {
  source: 'youtube',
  title: 'My Video',
  url: 'https://www.youtube.com/watch?v=abc',
  summary: 'A summary.',
  transcript: [],
  notes: [],
  highlights: [],
  selectionSummaries: [],
};

const writeText = vi.fn();
const update = vi.fn();
const open = vi.fn();

function stubDocument(execCommand: (command: string) => boolean) {
  vi.stubGlobal('document', {
    createElement: () => ({ value: '', select: () => undefined, remove: () => undefined }),
    body: { append: () => undefined },
    execCommand,
  });
}

function exportSummary() {
  const plan = buildExportPlan({ data, name: 'My Video', scope: 'summary', destination: 'obsidian' });
  return runExport(plan, { apiBase: 'https://api.test', contentId: 'content-1', gesture: beginExportGesture('obsidian') });
}

describe('Obsidian export', () => {
  beforeEach(() => {
    fetched.length = 0;
    writeText.mockReset().mockResolvedValue(undefined);
    update.mockReset().mockResolvedValue(undefined);
    open.mockReset();
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    vi.stubGlobal('window', { open });
    vi.stubGlobal('chrome', { tabs: { query: vi.fn().mockResolvedValue([{ id: 7 }]), update } });
  });

  it('tells the server which item and scope it exported, so the export is recorded', async () => {
    await exportSummary();

    expect(fetched).toHaveLength(1);
    expect(fetched[0]!.path).toBe('/exports/obsidian');
    expect(JSON.parse(String(fetched[0]!.init.body))).toEqual({ content_id: 'content-1', scope: 'summary' });
  });

  it('copies the note, then hands the link to the current tab without opening a new one', async () => {
    await exportSummary();

    expect(open).not.toHaveBeenCalled();
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('A summary.'));
    expect(update).toHaveBeenCalledWith(7, { url: expect.stringMatching(/^obsidian:\/\/new\?/) });
    expect(writeText.mock.invocationCallOrder[0]).toBeLessThan(update.mock.invocationCallOrder[0]!);
  });

  it('still copies when the panel has lost focus', async () => {
    writeText.mockRejectedValue(new Error('Document is not focused.'));
    const execCommand = vi.fn().mockReturnValue(true);
    stubDocument(execCommand);

    await exportSummary();

    expect(execCommand).toHaveBeenCalledWith('copy');
    expect(update).toHaveBeenCalled();
  });

  it('does not open Obsidian when nothing could be copied', async () => {
    writeText.mockRejectedValue(new Error('Document is not focused.'));
    stubDocument(vi.fn().mockReturnValue(false));

    await expect(exportSummary()).rejects.toThrow('Document is not focused.');
    expect(update).not.toHaveBeenCalled();
  });
});
