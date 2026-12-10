import { Packer } from 'docx';
import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { buildExportPlan, type ExportData } from '../features/exports/services/export-plan';
import { calloutsAsQuotes } from '../features/exports/services/markdown-export';
import { isRightToLeft } from '../features/exports/services/markdown-ast';
import { buildWordDocument } from '../features/exports/services/word-export';

const now = new Date('2026-12-08T10:00:00Z');

const video: ExportData = {
  source: 'youtube',
  url: 'https://www.youtube.com/watch?v=abc',
  title: 'Data Structures: Basics - YouTube',
  summary: '## Overview\nArrays and lists.\n\n## Key Takeaways\n- **Big O** - worst case\n- Space matters',
  transcript: [{ start_seconds: 5, text: 'Hello there' } as ExportData['transcript'][number]],
  notes: [{ id: '1', body: 'ملاحظة مهمة', source_text: null, start_seconds: 65, created_at: '2026-01-01T00:00:00Z' } as ExportData['notes'][number]],
  highlights: [],
  selectionSummaries: [],
};

async function documentXml(plan: ReturnType<typeof buildExportPlan>): Promise<string> {
  const buffer = await Packer.toBuffer(buildWordDocument(plan.documents[0]!));
  return strFromU8(unzipSync(new Uint8Array(buffer))['word/document.xml']!);
}

describe('PDF and Word export plans', () => {
  it('puts everything in one document, a section per kind, with a cover', () => {
    const plan = buildExportPlan({ data: video, name: '', scope: 'all', destination: 'word', now });
    expect(plan.documents).toHaveLength(1);
    const document = plan.documents[0]!;
    expect(document.kind).toBe('all');
    expect(document.path).toBe('Noetix/YouTube/Data Structures Basics/Data Structures Basics.docx');
    expect(document.mimeType).toContain('wordprocessingml');
    expect(document.content).toMatch(/^# Summary\n/);
    expect(document.content).toContain('\n# Transcript\n\n- **00:05** Hello there');
    expect(document.content).toContain('\n# Notes\n');
    expect(document.content).not.toContain('---\ntitle:'); // no front matter
    expect(document.cover).toEqual({
      title: 'Data Structures: Basics',
      section: 'YouTube',
      source: { label: 'Watch on YouTube', url: 'https://www.youtube.com/watch?v=abc' },
      exportedAt: now.toISOString(),
    });
  });

  it('names a single-kind PDF after the kind and skips empty kinds', () => {
    const plan = buildExportPlan({ data: video, name: 'Lecture', scope: 'notes', destination: 'pdf', now });
    expect(plan.documents[0]!.path).toBe('Noetix/YouTube/Lecture/Notes.pdf');
    expect(plan.documents[0]!.title).toBe('Lecture · Notes');
    expect(buildExportPlan({ data: video, name: '', scope: 'highlights', destination: 'pdf' }).documents).toEqual([]);
  });

  it('turns Obsidian callouts into quotes with a bold label', () => {
    expect(calloutsAsQuotes('> [!tip] Big O\n> worst case')).toBe('> **Big O**\n>\n> worst case');
    expect(calloutsAsQuotes('> [!info]\n> text')).toBe('> text');
  });

  it('does not link to a PDF on this computer', () => {
    const plan = buildExportPlan({ data: { ...video, source: 'pdf', url: 'file:///book.pdf', summary: 'Text' }, name: '', scope: 'summary', destination: 'pdf' });
    expect(plan.documents[0]!.cover!.source).toEqual({ label: 'PDF file on this computer', url: null });
  });
});

describe('Word documents', () => {
  it('detects direction from the first letter, like dir="auto"', () => {
    expect(isRightToLeft('12 ملاحظة')).toBe(true);
    expect(isRightToLeft('Hello مرحبا')).toBe(false);
    expect(isRightToLeft('  ')).toBe(false);
  });

  it('writes headings, lists, links and right-to-left paragraphs', async () => {
    const xml = await documentXml(buildExportPlan({ data: video, name: '', scope: 'all', destination: 'word', now }));
    expect(xml).toContain('Data Structures: Basics');
    expect(xml).toContain('w:val="Heading1"');
    expect(xml).toContain('Arrays and lists.');
    expect(xml).toContain('Big O');
    expect(xml).toContain('ملاحظة مهمة');
    expect(xml).toContain('<w:bidi/>');
    expect(xml).toContain('<w:rtl/>');
    expect(xml).toContain('<w:numPr>'); // bullets
    expect(xml).toContain('<w:pageBreakBefore/>'); // later sections start a page
    expect(xml).toContain('w:hyperlink');
  });

  it('writes tables', async () => {
    const data = { ...video, summary: '## Chapters\n| Time | Chapter | What |\n| --- | --- | --- |\n| 00:05 | Intro | Basics |' };
    const xml = await documentXml(buildExportPlan({ data, name: '', scope: 'summary', destination: 'word' }));
    expect(xml).toContain('<w:tbl>');
    expect(xml).toContain('Intro');
  });
});

describe('PDF layout', () => {
  const plan = () => buildExportPlan({ data: video, name: '', scope: 'all', destination: 'pdf', now });

  it('turns the document into page-sized units', async () => {
    const { documentUnits } = await import('../features/exports/services/document-html');
    const { units, tables } = documentUnits(plan().documents[0]!);
    expect(units[0]!.html).toContain('nx-cover');
    expect(units[0]!.html).toContain('Data Structures: Basics');
    const sections = units.filter((unit) => unit.html.includes('nx-h1'));
    expect(sections.map((unit) => unit.breakBefore)).toEqual([false, true, true]);
    expect(sections.every((unit) => unit.keepWithNext)).toBe(true);
    expect(units.some((unit) => unit.html.includes('dir="rtl"') && unit.html.includes('ملاحظة مهمة'))).toBe(true);
    expect(units.filter((unit) => unit.html.includes('nx-li')).length).toBeGreaterThanOrEqual(1);
    expect(units.some((unit) => unit.html.includes('nx-q-first') && unit.keepWithNext)).toBe(true);
    expect(tables).toEqual([]);
  });

  it('escapes text and keeps only web links', async () => {
    const { documentUnits } = await import('../features/exports/services/document-html');
    const document = { ...plan().documents[0]!, content: '# Notes\n\n<b>x</b> & [a](javascript:alert(1)) [b](https://x.com)' };
    const html = documentUnits(document).units.map((unit) => unit.html).join('');
    expect(html).not.toContain('<b>');
    expect(html).toContain('&amp;');
    expect(html).not.toContain('javascript:');
    expect(html).toContain('<a href="https://x.com">b</a>');
  });

  it('splits tables into rows under one header', async () => {
    const { documentUnits } = await import('../features/exports/services/document-html');
    const document = { ...plan().documents[0]!, content: '| A | B |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |' };
    const { units, tables } = documentUnits(document);
    expect(tables).toEqual([{ header: '<tr><th dir="ltr">A</th><th dir="ltr">B</th></tr>', columns: 2 }]);
    expect(units.filter((unit) => unit.row?.table === 0)).toHaveLength(2);
  });

  it('pages units: breaks, headings kept with what follows, tables, tall units', async () => {
    const { paginate } = await import('../features/exports/services/paginate');
    const units = [
      { html: 'cover' }, { html: 'p' }, { html: 'h', keepWithNext: true }, { html: 'p' },
      { html: 'h1', breakBefore: true, keepWithNext: true }, { html: 'r', row: { table: 0 } }, { html: 'r', row: { table: 0 } },
      { html: 'tall' },
    ];
    const pages = paginate({ units, heights: [100, 700, 50, 300, 40, 480, 480, 2500], tableOverhead: () => 60 }, 1000);
    expect(pages.map((page) => page.map((placed) => placed.index))).toEqual([[0, 1], [2, 3], [4, 5], [6], [7], [7], [7]]);
    expect(pages[4]![0]).toEqual({ index: 7, offset: 0, clip: 1000 });
    expect(pages[6]![0]).toEqual({ index: 7, offset: 2000, clip: 500 });
  });

  it('writes a valid PDF with one image per page and link areas', async () => {
    const { writePdf } = await import('../features/exports/services/pdf-writer');
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
    const bytes = writePdf({
      title: 'ملاحظات',
      layoutWidth: 794,
      pages: [
        { jpeg, pixelWidth: 2, pixelHeight: 3, links: [{ x: 64, y: 100, width: 120, height: 20, url: 'https://www.youtube.com/watch?v=abc&t=5s' }] },
        { jpeg, pixelWidth: 2, pixelHeight: 3, links: [] },
      ],
    });
    const text = new TextDecoder('latin1').decode(bytes);
    expect(text.startsWith('%PDF-1.4')).toBe(true);
    expect(text).toContain('/Count 2');
    expect(text.match(/\/Subtype \/Image/g)).toHaveLength(2);
    expect(text).toContain('/URI (https://www.youtube.com/watch?v=abc&t=5s)');
    expect(text).toContain('/Title <FEFF0645');
    // Every cross-reference entry points at its object.
    const xref = Number(text.match(/startxref\n(\d+)/)![1]);
    const entries = text.slice(xref).split('\n').slice(3).filter((line) => / 00000 n $/.test(line));
    entries.forEach((line, index) => {
      expect(text.slice(Number(line.slice(0, 10))).startsWith(`${index + 1} 0 obj`)).toBe(true);
    });
  });
});

describe('the cover title', () => {
  it('keeps the original title when the name is the default the dialog filled in', () => {
    const plan = buildExportPlan({ data: video, name: 'Data Structures Basics', scope: 'all', destination: 'pdf' });
    expect(plan.documents[0]!.cover!.title).toBe('Data Structures: Basics');
    expect(buildExportPlan({ data: video, name: 'My lecture', scope: 'all', destination: 'pdf' }).documents[0]!.cover!.title).toBe('My lecture');
  });
});
