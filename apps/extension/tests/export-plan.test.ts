import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  availableKinds,
  buildExportPlan,
  defaultExportName,
  exportFolder,
  exportPathPreview,
  flatFileName,
  hasContent,
  kindsForScope,
  sanitizeExportName,
  type ExportData,
} from '../features/exports/services/export-plan';
import { takePendingExport, savePendingExport } from '../features/exports/services/pending-export.store';

const storageData: Record<string, unknown> = {};
vi.mock('../infrastructure/storage/chrome-storage', () => ({
  chromeStorage: {
    async get(key?: string | string[] | null) {
      if (key === null || key === undefined) return { ...storageData };
      const list = Array.isArray(key) ? key : [key];
      const result: Record<string, unknown> = {};
      for (const k of list) if (k in storageData) result[k] = JSON.parse(JSON.stringify(storageData[k]));
      return result;
    },
    async set(items: Record<string, unknown>) { Object.assign(storageData, JSON.parse(JSON.stringify(items))); },
    async remove(key: string | string[]) { for (const k of Array.isArray(key) ? key : [key]) delete storageData[k]; },
  },
}));

beforeEach(() => {
  for (const key of Object.keys(storageData)) delete storageData[key];
});

function makeData(overrides: Partial<ExportData> = {}): ExportData {
  return {
    source: 'youtube',
    url: 'https://www.youtube.com/watch?v=abc123',
    title: 'My Video - YouTube',
    summary: '## Overview\nGreat video.',
    transcript: [{ text: 'Hello world', start_seconds: 0, duration: 3 }] as never[],
    notes: [{ id: '1', body: 'Important note', start_seconds: 10 }] as never[],
    highlights: [],
    selectionSummaries: [],
    ...overrides,
  };
}

function webData(overrides: Partial<ExportData> = {}): ExportData {
  return {
    source: 'webpage',
    url: 'https://example.com/article',
    title: 'Example Article',
    summary: 'A great article about testing.',
    transcript: [],
    notes: [{ id: '1', body: 'Web note' }] as never[],
    highlights: [{ id: 'h1', selected_text: 'highlighted text', color: 'yellow' }] as never[],
    selectionSummaries: [{ selected_text: 'some text', text: 'summary of selection' }],
    ...overrides,
  };
}

describe('availableKinds', () => {
  it('returns summary, transcript, highlights, notes for youtube', () => {
    expect(availableKinds('youtube')).toEqual(['summary', 'transcript', 'highlights', 'notes']);
  });

  it('returns summary, highlights, notes for webpage', () => {
    expect(availableKinds('webpage')).toEqual(['summary', 'highlights', 'notes']);
  });
});

describe('hasContent', () => {
  it('detects summary from summary text', () => {
    expect(hasContent(makeData(), 'summary')).toBe(true);
    expect(hasContent(makeData({ summary: '' }), 'summary')).toBe(false);
  });

  it('detects summary from selection summaries', () => {
    expect(hasContent(makeData({ summary: '', selectionSummaries: [{ selected_text: 'x', text: 'y' }] }), 'summary')).toBe(true);
  });

  it('detects transcript', () => {
    expect(hasContent(makeData(), 'transcript')).toBe(true);
    expect(hasContent(makeData({ transcript: [] }), 'transcript')).toBe(false);
  });

  it('detects notes with content', () => {
    expect(hasContent(makeData(), 'notes')).toBe(true);
    expect(hasContent(makeData({ notes: [{ id: '1', body: '  ' }] as never[] }), 'notes')).toBe(false);
  });

  it('detects highlights', () => {
    expect(hasContent(webData(), 'highlights')).toBe(true);
    expect(hasContent(webData({ highlights: [] }), 'highlights')).toBe(false);
  });
});

describe('sanitizeExportName', () => {
  it('removes reserved characters', () => {
    expect(sanitizeExportName('video: "the best?" <part 1>', 'fb')).toBe('video the best part 1');
  });

  it('limits to 120 characters', () => {
    const long = 'a'.repeat(200);
    expect(sanitizeExportName(long, 'fb').length).toBeLessThanOrEqual(120);
  });

  it('falls back when name is empty', () => {
    expect(sanitizeExportName('', 'Fallback')).toBe('Fallback');
    expect(sanitizeExportName('???', 'Fallback')).toBe('Fallback');
  });

  it('falls back to Untitled when both are empty', () => {
    expect(sanitizeExportName('', '')).toBe('Untitled');
  });

  it('removes trailing dots and spaces', () => {
    expect(sanitizeExportName('file...', 'fb')).toBe('file');
  });
});

describe('defaultExportName', () => {
  it('strips " - YouTube" from video title', () => {
    expect(defaultExportName({ source: 'youtube', title: 'Cool Video - YouTube' })).toBe('Cool Video');
  });

  it('uses webpage title as-is', () => {
    expect(defaultExportName({ source: 'webpage', title: 'My Article' })).toBe('My Article');
  });
});

describe('exportFolder', () => {
  it('builds correct folder for youtube', () => {
    expect(exportFolder('youtube', 'My Video')).toEqual(['Noetix', 'YouTube', 'My Video']);
  });

  it('builds correct folder for webpage', () => {
    expect(exportFolder('webpage', 'Article')).toEqual(['Noetix', 'Web Pages', 'Article']);
  });
});

describe('buildExportPlan', () => {
  it('builds markdown documents for youtube summary', () => {
    const plan = buildExportPlan({ data: makeData(), name: 'My Video', scope: 'summary', destination: 'markdown' });
    expect(plan.documents).toHaveLength(1);
    expect(plan.documents[0]!.kind).toBe('summary');
    expect(plan.documents[0]!.path).toBe('Noetix/YouTube/My Video/Summary.md');
    expect(plan.documents[0]!.mimeType).toBe('text/markdown;charset=utf-8');
  });

  it('builds txt documents', () => {
    const plan = buildExportPlan({ data: makeData(), name: 'My Video', scope: 'summary', destination: 'txt' });
    expect(plan.documents[0]!.path).toBe('Noetix/YouTube/My Video/Summary.txt');
    expect(plan.documents[0]!.mimeType).toBe('text/plain;charset=utf-8');
    expect(plan.documents[0]!.content).not.toContain('##');
  });

  it('builds notion documents without extension', () => {
    const plan = buildExportPlan({ data: makeData(), name: 'My Video', scope: 'summary', destination: 'notion' });
    expect(plan.documents[0]!.path).toBe('Noetix/YouTube/My Video/Summary');
    expect(plan.documents[0]!.content).not.toContain('---');
  });

  it('exports all kinds for youtube scope=all', () => {
    const plan = buildExportPlan({ data: makeData(), name: 'My Video', scope: 'all', destination: 'markdown' });
    expect(plan.documents.map((d) => d.kind)).toEqual(['summary', 'transcript', 'notes']);
  });

  it('skips empty kinds', () => {
    const data = makeData({ transcript: [] });
    const plan = buildExportPlan({ data, name: 'My Video', scope: 'all', destination: 'markdown' });
    expect(plan.documents.map((d) => d.kind)).toEqual(['summary', 'notes']);
  });

  it('produces single combined note for obsidian scope=all', () => {
    const plan = buildExportPlan({ data: makeData(), name: 'My Video', scope: 'all', destination: 'obsidian' });
    expect(plan.documents).toHaveLength(1);
    expect(plan.documents[0]!.kind).toBe('all');
    expect(plan.documents[0]!.path).toBe('Noetix/YouTube/My Video/My Video.md');
    expect(plan.documents[0]!.content).toContain('# Summary');
    expect(plan.documents[0]!.content).toContain('# Transcript');
    expect(plan.documents[0]!.content).toContain('# Notes');
  });

  it('obsidian single kind does not combine', () => {
    const plan = buildExportPlan({ data: makeData(), name: 'My Video', scope: 'summary', destination: 'obsidian' });
    expect(plan.documents).toHaveLength(1);
    expect(plan.documents[0]!.kind).toBe('summary');
    expect(plan.documents[0]!.path).toBe('Noetix/YouTube/My Video/Summary.md');
  });

  it('builds webpage documents with highlights', () => {
    const plan = buildExportPlan({ data: webData(), name: 'Article', scope: 'all', destination: 'markdown' });
    const kinds = plan.documents.map((d) => d.kind);
    expect(kinds).toEqual(['summary', 'highlights', 'notes']);
    expect(plan.documents[0]!.path).toBe('Noetix/Web Pages/Article/Summary.md');
    expect(plan.documents[1]!.path).toBe('Noetix/Web Pages/Article/Highlights.md');
  });

  it('sanitizes the name', () => {
    const plan = buildExportPlan({ data: makeData(), name: 'vid: "best?"', scope: 'summary', destination: 'markdown' });
    expect(plan.name).toBe('vid best');
    expect(plan.documents[0]!.path).toContain('vid best');
  });
});

describe('exportPathPreview', () => {
  it('shows full path for a specific scope', () => {
    expect(exportPathPreview('youtube', 'My Video', 'notes')).toBe('Noetix › YouTube › My Video › Notes');
  });

  it('omits kind for scope=all', () => {
    expect(exportPathPreview('webpage', 'Article', 'all')).toBe('Noetix › Web Pages › Article');
  });
});

describe('flatFileName', () => {
  it('replaces slashes with dashes', () => {
    expect(flatFileName('Noetix/YouTube/My Video/Summary.md')).toBe('Noetix - YouTube - My Video - Summary.md');
  });
});

describe('kindsForScope', () => {
  it('returns all available kinds with content for scope=all', () => {
    expect(kindsForScope(makeData(), 'all')).toEqual(['summary', 'transcript', 'notes']);
  });

  it('filters out empty kinds', () => {
    expect(kindsForScope(makeData({ transcript: [] }), 'all')).toEqual(['summary', 'notes']);
  });

  it('returns single kind for specific scope', () => {
    expect(kindsForScope(makeData(), 'summary')).toEqual(['summary']);
  });
});

describe('pending-export.store', () => {
  it('returns null when nothing is saved', async () => {
    expect(await takePendingExport('https://example.com')).toBe(null);
  });

  it('round-trips a saved intent for the matching URL', async () => {
    const intent = { url: 'https://example.com', destination: 'markdown' as const, scope: 'summary' as const, name: 'Test' };
    await savePendingExport(intent);
    const taken = await takePendingExport('https://example.com');
    expect(taken).toEqual(intent);
    expect(await takePendingExport('https://example.com')).toBe(null);
  });

  it('does not return an intent for a different URL', async () => {
    await savePendingExport({ url: 'https://a.com', destination: 'notion', scope: 'all' });
    expect(await takePendingExport('https://b.com')).toBe(null);
    expect(await takePendingExport('https://a.com')).not.toBe(null);
  });
});
