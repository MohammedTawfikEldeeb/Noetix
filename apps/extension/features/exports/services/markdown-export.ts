import { displayVideoTitle } from '../../../shared/utils/url';
import { formatTimestamp } from '../../../shared/utils/text';
import type { Note } from '../../notes/types/note.types';
import type { Segment } from '../../transcripts/types/transcript.types';

/** Pure Markdown builders for exports (Obsidian-flavoured callouts). */

export type ExportContentType = 'summary' | 'transcript';
export type ExportDestination = 'obsidian' | 'notion';

const LIST_ITEM = /^\s*(?:[-*+]\s+|\d+[.)]\s+)/;

const withTime = (url: string, seconds: number) => `${url}${url.includes('?') ? '&' : '?'}t=${Math.floor(seconds)}s`;

const callout = (kind: string, title: string, text: string) =>
  `> [!${kind}] ${title}\n${text.split(/\r?\n/).filter(Boolean).map((line) => `> ${line}`).join('\n')}`;

/** Filename-safe title (no reserved characters or trailing dots/spaces). */
export function safeFileTitle(title: string, fallback = 'YouTube video'): string {
  return displayVideoTitle(title)
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/g, '')
    .trim() || fallback;
}

/** Restyles a generated summary's known sections as Obsidian callouts with timestamp links. */
export function formatSummaryForExport(markdown: string, videoUrl: string): string {
  const sections: Array<{ title: string; lines: string[] }> = [];
  for (const line of markdown.split(/\r?\n/)) {
    const heading = line.match(/^##\s+(.+)$/);
    if (heading) sections.push({ title: heading[1]!.trim(), lines: [] });
    else if (sections.length) sections[sections.length - 1]!.lines.push(line);
  }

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

export function transcriptMarkdown(segments: readonly Segment[]): string {
  return `## Transcript\n\n${segments.map((segment) => `- **${formatTimestamp(segment.start_seconds)}** ${segment.text}`).join('\n')}`;
}

/** Full export document with front matter for a video summary or transcript. */
export function videoExportMarkdown(input: { url: string; contentType: ExportContentType; summary: string; transcript: readonly Segment[] }): string {
  const content = input.contentType === 'summary' ? formatSummaryForExport(input.summary, input.url) : transcriptMarkdown(input.transcript);
  return `---\ntags:\n  - youtube\n  - noetix\ncontent_type: ${input.contentType}\nsource_url: ${JSON.stringify(input.url)}\n---\n\n> [!info] Source video\n> [Watch on YouTube](${input.url})\n\n${content}`;
}

/** Markdown file for one or more timestamped video notes. */
export function videoNotesMarkdown(input: { url: string; title: string; notes: readonly Note[]; scope: 'current' | 'all' }): { filename: string; markdown: string } {
  const { url, notes, scope } = input;
  const body = notes.map((note, index) => {
    const seconds = note.start_seconds ?? null;
    const at = seconds === null ? 'No timestamp' : formatTimestamp(seconds);
    const watchUrl = seconds === null ? url : withTime(url, seconds);
    const source = note.source_text ? `\n\n> ${note.source_text.replace(/\r?\n/g, ' ')}` : '';
    return `## ${at}${notes.length > 1 ? ` · Note ${index + 1}` : ''}\n\n${note.body}${source}\n\n[Open this moment on YouTube](${watchUrl})`;
  }).join('\n\n---\n\n');
  const title = displayVideoTitle(input.title).replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim() || 'YouTube video';
  return {
    filename: `${title}${scope === 'all' ? ' - notes' : ' - note'}.md`,
    markdown: `# ${title} · ${scope === 'all' ? 'Notes' : 'Note'}\n\n> [Watch on YouTube](${url})\n\n${body}\n`,
  };
}
