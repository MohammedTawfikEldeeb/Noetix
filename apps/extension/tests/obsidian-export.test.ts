import { beforeEach, describe, expect, it, vi } from 'vitest';

const fetched: Array<{ path: string; init: RequestInit }> = [];

vi.mock('../features/auth/services/auth.service', () => ({
  async authenticatedFetch(_apiBase: string, path: string, init: RequestInit) {
    fetched.push({ path, init });
    return new Response(null, { status: 204 });
  },
}));

import { runExport } from '../features/exports/services/export.service';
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

describe('Obsidian export', () => {
  beforeEach(() => {
    fetched.length = 0;
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
  });

  it('tells the server which item and scope it exported, so the export is recorded', async () => {
    const plan = buildExportPlan({ data, name: 'My Video', scope: 'summary', destination: 'obsidian' });
    const replace = vi.fn();
    const handoffWindow = { location: { replace }, close: vi.fn() } as unknown as Window;

    await runExport(plan, { apiBase: 'https://api.test', contentId: 'content-1', gesture: { downloadsPermission: null, handoffWindow } });

    expect(fetched).toHaveLength(1);
    expect(fetched[0]!.path).toBe('/exports/obsidian');
    expect(JSON.parse(String(fetched[0]!.init.body))).toEqual({ content_id: 'content-1', scope: 'summary' });
    expect(replace).toHaveBeenCalledWith(expect.stringMatching(/^obsidian:\/\/new\?/));
  });
});
