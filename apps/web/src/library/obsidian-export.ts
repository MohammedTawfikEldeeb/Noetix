/**
 * "Export to Obsidian" from the library. Same vault layout and note shape as the extension
 * (`Noetix/<section>/<name>/…`, YAML front matter), so both write to the same places.
 * Obsidian takes one note per link: several sections are combined into one note.
 */
import { buildExportDocuments, trackObsidianExport, type ExportDocument } from './library.api';
import type { LibraryItemDetail, SourceType } from './library.types';

const SECTION: Record<SourceType, string> = { youtube: 'YouTube', webpage: 'Web Pages', pdf: 'PDFs' };
const TITLE: Record<ExportDocument['kind'], string> = {
  summary: 'Summary',
  highlights: 'Highlights',
  notes: 'Notes',
  transcript: 'Transcript',
};
const FALLBACK: Record<SourceType, string> = { youtube: 'YouTube video', webpage: 'Web page', pdf: 'PDF document' };

function safeName(title: string, fallback: string): string {
  return title
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120)
    .replace(/[. ]+$/g, '')
    .trim() || fallback;
}

export type ObsidianNote = { path: string; content: string; scope: ExportDocument['kind'] | 'all' };

export function buildObsidianNote(detail: LibraryItemDetail): ObsidianNote | null {
  const documents = buildExportDocuments(detail);
  if (!documents.length) return null;
  const name = safeName(detail.title ?? '', FALLBACK[detail.source_type]);
  const single = documents.length === 1 ? documents[0]! : null;
  const scope = single ? single.kind : 'all';
  const body = single ? single.markdown : documents.map((doc) => `# ${TITLE[doc.kind]}\n\n${doc.markdown}`).join('\n\n');

  const url = detail.url ?? '';
  // A PDF from the user's computer has no address anyone could open.
  const source = /^https?:\/\//i.test(url)
    ? `[${detail.source_type === 'youtube' ? 'Watch on YouTube' : detail.source_type === 'pdf' ? 'Open the PDF' : 'Open the page'}](${url})`
    : 'PDF file on this computer';
  const title = single ? `${name} · ${TITLE[single.kind]}` : name;
  const content = `---\ntitle: ${JSON.stringify(title)}\ntags:\n  - ${detail.source_type}\n  - noetix\ncontent_type: ${scope}\nsource_url: ${JSON.stringify(url)}\n---\n\n> [!info] Source\n> ${source}\n\n${body}\n`;

  return { path: `Noetix/${SECTION[detail.source_type]}/${name}/${single ? TITLE[single.kind] : name}.md`, content, scope };
}

async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch (error) {
    // The browser can refuse after the wait for the server; the older copy command still works.
    const field = document.createElement('textarea');
    field.value = text;
    document.body.append(field);
    field.select();
    const copied = document.execCommand('copy');
    field.remove();
    if (!copied) throw error;
  }
}

/** Counts the export against the plan first (a used-up plan refuses before Obsidian opens),
 *  then copies the note and asks Obsidian to create it from the clipboard. */
export async function exportToObsidian(token: string, detail: LibraryItemDetail): Promise<string> {
  const note = buildObsidianNote(detail);
  if (!note) throw new Error('Nothing to export for this item yet.');
  await trackObsidianExport(token, { contentId: detail.id, scope: note.scope });
  await copyText(note.content);
  window.location.assign(`obsidian://new?file=${encodeURIComponent(note.path)}&clipboard=true&overwrite=true&paneType=tab`);
  return note.path;
}
