import { displayVideoTitle } from '../../../shared/utils/url';
import type { Highlight } from '../../highlights/types/highlight.types';
import type { Note } from '../../notes/types/note.types';
import type { Segment } from '../../transcripts/types/transcript.types';
import {
  calloutsAsQuotes,
  formatSummaryForExport,
  highlightsBody,
  markdownToPlainText,
  notesBody,
  sourceReference,
  transcriptMarkdown,
  webpageSummaryBody,
  withFrontMatter,
  type ExportDestination,
  type ExportKind,
  type ExportScope,
  type ExportSourceType,
} from './markdown-export';

/**
 * Where every export goes, and what it contains. Single source of truth for the
 * `Noetix/<section>/<name>/<Document>` layout used by every destination.
 */

export const EXPORT_ROOT = 'Noetix';
export const SECTION_FOR: Record<ExportSourceType, string> = { youtube: 'YouTube', webpage: 'Web Pages', pdf: 'PDFs' };
export const KIND_TITLE: Record<ExportKind, string> = { summary: 'Summary', transcript: 'Transcript', notes: 'Notes', highlights: 'Highlights' };
const MAX_NAME_LENGTH = 120;
const DOCUMENT_FORMAT = {
  pdf: { extension: '.pdf', mimeType: 'application/pdf' },
  word: { extension: '.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
} as const;

/** Everything an item can export, as currently shown in the panel. */
export type ExportData = {
  source: ExportSourceType;
  url: string;
  title: string;
  summary: string;
  transcript: readonly Segment[];
  notes: readonly Note[];
  highlights: readonly Highlight[];
  selectionSummaries: ReadonlyArray<{ selected_text: string; text: string }>;
};

/** Title block of a formatted document (PDF, Word). */
export type DocumentCover = {
  title: string;
  /** e.g. `YouTube`, `Web Pages`. */
  section: string;
  source: { label: string; url: string | null };
  exportedAt: string;
};

export type ExportDocument = {
  /** `all` for a combined document: Obsidian's single note, or a PDF/Word document of several sections. */
  kind: ExportKind | 'all';
  title: string;
  /** Path relative to the destination root, e.g. `Noetix/YouTube/My video/Notes.md`. */
  path: string;
  content: string;
  mimeType: string;
  /** PDF and Word only: the title block printed above the content. */
  cover?: DocumentCover;
};

export type ExportPlan = {
  name: string;
  folder: string[];
  scope: ExportScope;
  destination: ExportDestination;
  documents: ExportDocument[];
};

export function availableKinds(source: ExportSourceType): ExportKind[] {
  return source === 'youtube' ? ['summary', 'transcript', 'highlights', 'notes'] : ['summary', 'highlights', 'notes'];
}

export function hasContent(data: ExportData, kind: ExportKind): boolean {
  switch (kind) {
    case 'summary': return Boolean(data.summary.trim()) || data.selectionSummaries.some((item) => item.text.trim());
    case 'transcript': return data.transcript.length > 0;
    case 'notes': return data.notes.some((note) => note.body.trim());
    case 'highlights': return data.highlights.length > 0;
  }
}

/** Kinds that would actually be exported for a scope (empty ones are skipped). */
export function kindsForScope(data: ExportData, scope: ExportScope): ExportKind[] {
  const kinds = scope === 'all' ? availableKinds(data.source) : [scope];
  return kinds.filter((kind) => availableKinds(data.source).includes(kind) && hasContent(data, kind));
}

/** Folder/file-safe item name: no reserved characters, no trailing dots, at most 120 characters. */
export function sanitizeExportName(name: string, fallback: string): string {
  const clean = (value: string) => value
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_NAME_LENGTH)
    .replace(/[. ]+$/g, '')
    .trim();
  return clean(name) || clean(fallback) || 'Untitled';
}

/** Default item name: the video title (without " - YouTube") or the page title. */
export function defaultExportName(data: Pick<ExportData, 'source' | 'title'>): string {
  const title = data.source === 'youtube' ? displayVideoTitle(data.title) : data.title;
  return sanitizeExportName(title, { youtube: 'YouTube video', webpage: 'Web page', pdf: 'PDF document' }[data.source]);
}

export function exportFolder(source: ExportSourceType, name: string): string[] {
  return [EXPORT_ROOT, SECTION_FOR[source], name];
}

function bodyFor(data: ExportData, kind: ExportKind): string {
  switch (kind) {
    case 'summary':
      return data.source === 'youtube'
        ? formatSummaryForExport(data.summary, data.url)
        : webpageSummaryBody({ summary: data.summary, selections: data.selectionSummaries });
    case 'transcript': return transcriptMarkdown(data.transcript);
    case 'notes': return notesBody({ source: data.source, url: data.url, notes: data.notes.filter((note) => note.body.trim()) });
    case 'highlights': return highlightsBody({ highlights: data.highlights, url: data.url });
  }
}

function render(destination: ExportDestination, data: ExportData, title: string, contentType: ExportScope, body: string) {
  if (destination === 'notion') return { content: body, mimeType: 'text/markdown', extension: '' };
  const markdown = withFrontMatter({ source: data.source, url: data.url, title, contentType, body });
  if (destination === 'txt') return { content: markdownToPlainText(markdown), mimeType: 'text/plain;charset=utf-8', extension: '.txt' };
  return { content: markdown, mimeType: 'text/markdown;charset=utf-8', extension: '.md' };
}

/**
 * Builds the documents for one export. Notion, Markdown and TXT get one
 * document per kind; Obsidian's "everything" is a single combined note,
 * because Obsidian accepts one note per link. PDF and Word are always one
 * document, read from start to end, with a `#` heading per section.
 */
export function buildExportPlan(input: { data: ExportData; name: string; scope: ExportScope; destination: ExportDestination; now?: Date }): ExportPlan {
  const { data, scope, destination } = input;
  const name = sanitizeExportName(input.name, defaultExportName(data));
  const folder = exportFolder(data.source, name);
  const kinds = kindsForScope(data, scope);
  const base = folder.join('/');

  if (destination === 'pdf' || destination === 'word') {
    if (!kinds.length) return { name, folder, scope, destination, documents: [] };
    const format = DOCUMENT_FORMAT[destination];
    const single = scope !== 'all' && kinds.length === 1;
    const title = single ? `${name} · ${KIND_TITLE[kinds[0]!]}` : name;
    const fileName = single ? KIND_TITLE[kinds[0]!] : name;
    // The cover keeps the name as written (a colon, say); only the file name has to be file-safe.
    // The dialog fills in the file-safe default name: unchanged, it stands for the title itself.
    const typed = input.name.replace(/\s+/g, ' ').trim();
    const original = (data.source === 'youtube' ? displayVideoTitle(data.title) : data.title).trim();
    const displayName = (typed && typed !== defaultExportName(data) ? typed : original) || name;
    const content = kinds.map((kind) => {
      // The section heading already names the kind: drop a body heading that repeats it (the transcript's).
      const body = bodyFor(data, kind).replace(new RegExp(`^##\\s+${KIND_TITLE[kind]}\\s*\\n+`), '');
      return `# ${KIND_TITLE[kind]}\n\n${calloutsAsQuotes(body)}`;
    }).join('\n\n');
    const cover: DocumentCover = {
      title: single ? `${displayName} · ${KIND_TITLE[kinds[0]!]}` : displayName,
      section: SECTION_FOR[data.source],
      source: sourceReference(data.source, data.url),
      exportedAt: (input.now ?? new Date()).toISOString(),
    };
    return {
      name, folder, scope, destination,
      documents: [{ kind: single ? kinds[0]! : 'all', title, path: `${base}/${fileName}${format.extension}`, content, mimeType: format.mimeType, cover }],
    };
  }

  if (destination === 'obsidian' && scope === 'all' && kinds.length > 1) {
    const body = kinds.map((kind) => `# ${KIND_TITLE[kind]}\n\n${bodyFor(data, kind)}`).join('\n\n');
    const rendered = render(destination, data, name, 'all', body);
    return { name, folder, scope, destination, documents: [{ kind: 'all', title: name, path: `${base}/${name}${rendered.extension}`, content: rendered.content, mimeType: rendered.mimeType }] };
  }

  const documents = kinds.map((kind): ExportDocument => {
    const title = KIND_TITLE[kind];
    const rendered = render(destination, data, `${name} · ${title}`, kind, bodyFor(data, kind));
    return { kind, title, path: `${base}/${title}${rendered.extension}`, content: rendered.content, mimeType: rendered.mimeType };
  });
  return { name, folder, scope, destination, documents };
}

/** Human-readable location, e.g. `Noetix › YouTube › My video › Notes`. */
export function exportPathPreview(source: ExportSourceType, name: string, scope: ExportScope): string {
  const parts = [...exportFolder(source, name)];
  if (scope !== 'all') parts.push(KIND_TITLE[scope]);
  return parts.join(' › ');
}

/** Single-file name used when files cannot be placed in folders (no downloads permission). */
export function flatFileName(path: string): string {
  return path.split('/').join(' - ');
}
