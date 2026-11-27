import { describe, expect, it } from 'vitest';
import { availableKinds, buildExportPlan, type ExportData } from '../features/exports/services/export-plan';

const data: ExportData = {
  source: 'pdf', url: 'https://example.com/book.pdf', title: 'AI Engineering', summary: '## Overview\nText', transcript: [],
  notes: [{ id: '1', body: 'My note', source_text: 'A passage', created_at: '2026-01-01T00:00:00Z' }],
  highlights: [], selectionSummaries: [],
};

describe('exporting a PDF', () => {
  it('files it under PDFs with the same documents a webpage has', () => {
    expect(availableKinds('pdf')).toEqual(['summary', 'highlights', 'notes']);
    const plan = buildExportPlan({ data, name: '', scope: 'notes', destination: 'markdown' });
    expect(plan.documents[0]!.path).toBe('Noetix/PDFs/AI Engineering/Notes.md');
    expect(plan.documents[0]!.content).toContain('My note');
    expect(plan.documents[0]!.content).toContain('A passage');
    expect(plan.documents[0]!.content).toContain('[Open the PDF](https://example.com/book.pdf)');
  });

  it('does not link to a file on this computer', () => {
    const plan = buildExportPlan({ data: { ...data, url: 'file:///book.pdf' }, name: '', scope: 'notes', destination: 'markdown' });
    expect(plan.documents[0]!.content).toContain('PDF file on this computer');
    expect(plan.documents[0]!.content).not.toContain('](file:');
  });
});
