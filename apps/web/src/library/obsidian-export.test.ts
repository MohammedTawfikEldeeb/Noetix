import { describe, expect, it } from 'vitest';
import { buildObsidianNote } from './obsidian-export';
import type { LibraryItemDetail } from './library.types';

const item = (overrides: Record<string, unknown>) => ({
  id: 'c1', source_type: 'pdf', source_id: 'abc', title: 'A: report / 2026.', url: 'file:///report.pdf',
  summary: { text: 'The summary.' }, selection_summaries: [], highlights: [], notes: [], transcript: null,
  ...overrides,
}) as unknown as LibraryItemDetail;

describe('Obsidian export from the library', () => {
  it('puts one section in its own file under the PDFs folder', () => {
    const note = buildObsidianNote(item({}))!;
    expect(note.path).toBe('Noetix/PDFs/A report 2026/Summary.md');
    expect(note.scope).toBe('summary');
    expect(note.content).toContain('title: "A report 2026 · Summary"');
    expect(note.content).toContain('> PDF file on this computer');
    expect(note.content).toContain('The summary.');
  });

  it('combines several sections into one note, because Obsidian takes one per link', () => {
    const note = buildObsidianNote(item({ url: 'https://example.com/a.pdf', highlights: [{ id: 'h', selected_text: 'kept line' }] }))!;
    expect(note.path).toBe('Noetix/PDFs/A report 2026/A report 2026.md');
    expect(note.scope).toBe('all');
    expect(note.content).toContain('# Summary\n\nThe summary.');
    expect(note.content).toContain('# Highlights\n\n> kept line');
    expect(note.content).toContain('[Open the PDF](https://example.com/a.pdf)');
  });

  it('has nothing to export for an empty item', () => {
    expect(buildObsidianNote(item({ summary: null }))).toBeNull();
  });
});
