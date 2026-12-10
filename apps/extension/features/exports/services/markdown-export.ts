import { formatTimestamp } from '../../../shared/utils/text';
import type { Highlight, HighlightColor } from '../../highlights/types/highlight.types';
import { videoRange } from '../../highlights/utils/highlight.utils';
import type { Note } from '../../notes/types/note.types';
import type { Segment } from '../../transcripts/types/transcript.types';

/**
 * Pure Markdown builders for export documents. Bodies use `##` headings so a
 * combined document can nest them under a `#` section heading.
 */

export type ExportDestination = 'notion' | 'obsidian' | 'pdf' | 'word' | 'markdown' | 'txt';
export type ExportKind = 'summary' | 'transcript' | 'notes' | 'highlights';
export type ExportScope = ExportKind | 'all';
export type ExportSourceType = 'youtube' | 'webpage' | 'pdf';

export const EXPORT_DESTINATIONS: readonly ExportDestination[] = ['notion', 'obsidian', 'pdf', 'word', 'markdown', 'txt'];

/** Destinations that produce one formatted document (PDF, Word) rather than notes or plain files. */
export const DOCUMENT_DESTINATIONS: readonly ExportDestination[] = ['pdf', 'word'];

const LIST_ITEM = /^\s*(?:[-*+]\s+|\d+[.)]\s+)/;

const withTime = (url: string, seconds: number) => `${url}${url.includes('?') ? '&' : '?'}t=${Math.floor(seconds)}s`;

const callout = (kind: string, title: string, text: string) =>
  `> [!${kind}] ${title}\n${text.split(/\r?\n/).filter(Boolean).map((line) => `> ${line}`).join('\n')}`;

const quote = (text: string) => text.split(/\r?\n/).map((line) => `> ${line}`).join('\n');

/** Restyles a generated video summary's known sections as callouts with timestamp links. */
export function formatSummaryForExport(markdown: string, videoUrl: string): string {
  const sections: Array<{ title: string; lines: string[] }> = [];
  for (const line of markdown.split(/\r?\n/)) {
    const heading = line.match(/^##\s+(.+)$/);
    if (heading) sections.push({ title: heading[1]!.trim(), lines: [] });
    else if (sections.length) sections[sections.length - 1]!.lines.push(line);
  }
  // Summaries without `##` sections (e.g. very short ones) are kept as written.
  if (!sections.length) return markdown.trim();

  return sections.map(({ title, lines }) => {
    const text = lines.join('\n').trim();
    if (!text) return '';
    if (/^overview$/i.test(title)) return callout('abstract', 'The big picture', text);
    if (/^key takeaways$/i.test(title)) {
      const points = text.split(/\r?\n/).filter((line) => LIST_ITEM.test(line));
      if (!points.length) return `## ${title}\n\n${text}`;
      return `## ${title}\n\n${points.map((point) => {
        const content = point.replace(LIST_ITEM, '').trim();
        const labeled = content.match(/^\*\*(.+?)\*\*\s*[-–—:：]\s*(.+)$/);
        const label = labeled?.[1] ?? 'Key idea';
        const detail = labeled?.[2] ?? content.replace(/^\*\*|\*\*$/g, '');
        return `> [!tip] ${label}\n> ${detail}`;
      }).join('\n\n')}`;
    }
    if (/^evidence and examples$/i.test(title)) {
      const items = text.split(/\r?\n/).filter((line) => LIST_ITEM.test(line));
      if (!items.length) return `## ${title}\n\n${text}`;
      return `## ${title}\n\n${items.map((item) => `- ${item.replace(LIST_ITEM, '').trim()}`).join('\n')}`;
    }
    if (/^nuance and conclusion$/i.test(title)) return callout('summary', 'The takeaway', text);
    if (/^chapters$/i.test(title)) {
      const rows = text.split(/\r?\n/).filter((line) => /^\|/.test(line) && !/^\|\s*:?-{3,}/.test(line));
      const chapters = rows.slice(1).map((row) => row.split('|').slice(1, -1).map((cell) => cell.trim()));
      const tableRows = chapters.map(([time, name, description]) => {
        const parts = time?.match(/^(\d{2}):(\d{2})(?::(\d{2}))?$/);
        const at = parts ? (parts[3] ? Number(parts[1]) * 3600 + Number(parts[2]) * 60 + Number(parts[3]) : Number(parts[1]) * 60 + Number(parts[2])) : null;
        const link = at === null ? time : `[${time}](${withTime(videoUrl, at)})`;
        return [link ?? '', name ?? '', description ?? ''].map((cell) => cell.replace(/\|/g, '\\|'));
      });
      return `## ${title}\n\n| Timestamp | Chapter | What is covered |\n| --- | --- | --- |\n${tableRows.map((row) => `| ${row.join(' | ')} |`).join('\n')}`;
    }
    return `## ${title}\n\n${text}`;
  }).filter(Boolean).join('\n\n');
}

/** Page summary followed by the summaries of selected passages. */
export function webpageSummaryBody(input: { summary: string; selections: ReadonlyArray<{ selected_text: string; text: string }> }): string {
  const parts: string[] = [];
  if (input.summary.trim()) parts.push(input.summary.trim());
  const selections = input.selections.filter((item) => item.text.trim());
  if (selections.length) {
    parts.push(`## Selection summaries\n\n${selections.map((item) => `${quote(item.selected_text.trim())}\n\n${item.text.trim()}`).join('\n\n---\n\n')}`);
  }
  return parts.join('\n\n');
}

export function transcriptMarkdown(segments: readonly Segment[]): string {
  return `## Transcript\n\n${segments.map((segment) => `- **${formatTimestamp(segment.start_seconds)}** ${segment.text}`).join('\n')}`;
}

/** All notes for one item: timestamped for videos, anchored by their quoted passage for webpages. */
export function notesBody(input: { source: ExportSourceType; url: string; notes: readonly Note[] }): string {
  return input.notes.map((note, index) => {
    const seconds = note.start_seconds ?? null;
    const heading = input.source === 'youtube'
      ? (seconds === null ? `Note ${index + 1}` : `${formatTimestamp(seconds)} · Note ${index + 1}`)
      : `Note ${index + 1}`;
    const source = note.source_text ? `\n\n${quote(note.source_text.replace(/\r?\n/g, ' '))}` : '';
    const link = input.source === 'youtube' && seconds !== null ? `\n\n[Open this moment on YouTube](${withTime(input.url, seconds)})` : '';
    // A passage saved without any comment has the passage as its body: export it once, quoted.
    const comment = source && note.body.trim() === note.source_text?.trim() ? '' : `\n\n${note.body.trim()}`;
    return `## ${heading}${comment}${source}${link}`;
  }).join('\n\n---\n\n');
}

const COLOR_LABEL: Record<HighlightColor, string> = {
  yellow: 'Yellow',
  green: 'Green',
  blue: 'Blue',
  pink: 'Pink',
  purple: 'Purple',
  orange: 'Orange',
  red: 'Red',
};
const COLOR_ORDER: HighlightColor[] = ['yellow', 'green', 'blue', 'pink', 'purple', 'orange', 'red'];

/** Highlights grouped by color, each as a quoted passage; video ones link to their moment. */
export function highlightsBody(input: { highlights: readonly Highlight[]; url?: string }): string {
  const passage = (item: Highlight) => {
    const start = videoRange(item.anchor_data)?.start;
    const quoted = quote(item.selected_text.trim());
    return start === undefined || !input.url ? quoted : `${quoted}\n\n[${formatTimestamp(start)}](${withTime(input.url, start)})`;
  };
  return COLOR_ORDER
    .map((color) => ({ color, items: input.highlights.filter((item) => item.color === color)
      .sort((a, b) => (videoRange(a.anchor_data)?.start ?? 0) - (videoRange(b.anchor_data)?.start ?? 0)) }))
    .filter((group) => group.items.length)
    .map((group) => `## ${COLOR_LABEL[group.color]}\n\n${group.items.map(passage).join('\n\n')}`)
    .join('\n\n');
}

/** Where an export came from. A PDF from this computer has no address anyone could open: only a label is kept. */
export function sourceReference(source: ExportSourceType, url: string): { label: string; url: string | null } {
  if (source === 'youtube') return { label: 'Watch on YouTube', url };
  if (source === 'webpage') return { label: 'Open the page', url };
  return url.startsWith('file:') ? { label: 'PDF file on this computer', url: null } : { label: 'Open the PDF', url };
}

/** YAML front matter + source link for Markdown/Obsidian files. */
export function withFrontMatter(input: { source: ExportSourceType; url: string; title: string; contentType: ExportScope; body: string }): string {
  const sourceTag = input.source;
  const reference = sourceReference(input.source, input.url);
  const sourceLabel = reference.url ? `[${reference.label}](${reference.url})` : reference.label;
  return `---\ntitle: ${JSON.stringify(input.title)}\ntags:\n  - ${sourceTag}\n  - noetix\ncontent_type: ${input.contentType}\nsource_url: ${JSON.stringify(input.url)}\n---\n\n> [!info] Source\n> ${sourceLabel}\n\n${input.body}\n`;
}

/** Plain-text rendering of export Markdown, for TXT files. */
export function markdownToPlainText(markdown: string): string {
  const out: string[] = [];
  const lines = markdown.replace(/\r/g, '').split('\n');
  let inFrontMatter = lines[0] === '---';
  for (let index = inFrontMatter ? 1 : 0; index < lines.length; index += 1) {
    const raw = lines[index]!;
    if (inFrontMatter) {
      if (raw === '---') inFrontMatter = false;
      continue;
    }
    let line = raw
      .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)')
      .replace(/\*\*(.+?)\*\*|__(.+?)__/g, '$1$2')
      .replace(/`([^`]+)`/g, '$1');
    const heading = line.match(/^(#{1,6})\s+(.+)$/);
    if (heading) {
      const text = heading[2]!.trim();
      out.push('', heading[1]!.length <= 1 ? text.toUpperCase() : text, '-'.repeat(Math.min(60, text.length)));
      continue;
    }
    if (/^\|\s*:?-{3,}/.test(line)) continue;
    if (/^\|/.test(line)) {
      out.push(line.split('|').slice(1, -1).map((cell) => cell.trim()).join('  ·  '));
      continue;
    }
    if (/^[-*_]{3,}$/.test(line.trim())) { out.push('', '* * *', ''); continue; }
    line = line
      .replace(/^>\s*\[!\w+\]\s*/, '')
      .replace(/^>\s?/, '    ')
      .replace(/^\s*[-*+]\s+/, '• ');
    out.push(line);
  }
  return `${out.join('\n').replace(/\n{3,}/g, '\n\n').trim()}\n`;
}

/**
 * Export Markdown made ready for a formatted document (PDF, Word): Obsidian callouts
 * (`> [!tip] Label`) become a quote whose first paragraph is the bold label.
 */
export function calloutsAsQuotes(markdown: string): string {
  return markdown.replace(/\r/g, '').split('\n').flatMap((line) => {
    const callout = line.match(/^>\s*\[!\w+\]\s*(.*)$/);
    if (!callout) return [line];
    const title = callout[1]!.trim();
    return title ? [`> **${title}**`, '>'] : [];
  }).join('\n');
}
