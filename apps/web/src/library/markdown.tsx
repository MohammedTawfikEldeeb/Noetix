import type { ReactNode } from 'react';

const INLINE_TOKEN = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^)\s]+\)|【\d{1,2}:\d{2}(?::\d{2})?】|\[\d{1,3}:\d{2}(?::\d{2})?\]|\((?:pp?|ص)\.?\s?\d{1,4}(?:\s?[–-]\s?\d{1,4})?(?:\s?[,،]\s?\d{1,4})*\))/g;

function parseTimestampSeconds(token: string): number | null {
  const inner = token.replace(/^[【[]|[】\]]$/g, '');
  const parts = inner.split(':').map((value) => Number(value));
  if (parts.some((part) => !Number.isFinite(part))) return null;
  if (parts.length === 2) return parts[0]! * 60 + parts[1]!;
  if (parts.length === 3) return parts[0]! * 3600 + parts[1]! * 60 + parts[2]!;
  return null;
}

function parseCitationPage(token: string): number | null {
  if (!/^\((?:pp?|ص)\.?\s?\d{1,4}(?:\s?[–-]\s?\d{1,4})?(?:\s?[,،]\s?\d{1,4})*\)$/.test(token)) return null;
  const page = Number(token.match(/\d{1,4}/)?.[0]);
  return Number.isFinite(page) && page >= 1 ? page : null;
}

export function containsArabic(text: string): boolean {
  return /[؀-ۿݐ-ݿࢠ-ࣿ]/.test(text);
}

export function renderInline(
  text: string,
  youtubeVideoId?: string | null,
  onPageJump?: (page: number) => void,
): ReactNode[] {
  const parts = text.split(INLINE_TOKEN);
  return parts.map((part, index) => {
    if (!part) return null;
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <strong key={index}>{renderInline(part.slice(2, -2), youtubeVideoId, onPageJump)}</strong>;
    }
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      return <em key={index}>{part.slice(1, -1)}</em>;
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return <code key={index}>{part.slice(1, -1)}</code>;
    }
    if (part.startsWith('[')) {
      const linkMatch = part.match(/^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/);
      if (linkMatch) {
        return (
          <a key={index} href={linkMatch[2]} target="_blank" rel="noreferrer" className="lib-inline-link">
            {linkMatch[1]}
          </a>
        );
      }
    }
    if ((part.startsWith('【') && part.endsWith('】')) || /^\[\d{1,3}:\d{2}(?::\d{2})?\]$/.test(part)) {
      const seconds = parseTimestampSeconds(part);
      const label = part.slice(1, -1);
      if (seconds !== null && youtubeVideoId) {
        return (
          <a
            key={index}
            href={`https://www.youtube.com/watch?v=${encodeURIComponent(youtubeVideoId)}&t=${seconds}s`}
            target="_blank"
            rel="noreferrer"
            className="lib-ts-pill"
          >
            {label}
          </a>
        );
      }
      return <span key={index} className="lib-ts-pill static">{label}</span>;
    }
    if (/^\((?:pp?|ص)\.?\s?\d/.test(part)) {
      const page = onPageJump ? parseCitationPage(part) : null;
      if (page !== null && onPageJump) {
        return (
          <button type="button" key={index} className="lib-page-pill is-clickable" onClick={() => onPageJump(page)}>
            {part}
          </button>
        );
      }
      return <span key={index} className="lib-page-pill">{part}</span>;
    }
    return part;
  });
}

export function isTableSeparator(line: string): boolean {
  return /^\s*\|(?:\s*:?-+:?\s*\|)+\s*$/.test(line);
}

export function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

/**
 * Renders Markdown safely into React elements (zero raw HTML) with automatic RTL direction,
 * clickable YouTube timestamp badges, and styled PDF page citation pills.
 */
export function MarkdownView({
  text,
  youtubeVideoId,
  onPageJump,
}: {
  text: string;
  youtubeVideoId?: string | null;
  onPageJump?: (page: number) => void;
}) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index]!;
    if (!line.trim()) {
      index += 1;
      continue;
    }

    if (line.trim().startsWith('```')) {
      const codeLines: string[] = [];
      index += 1;
      while (index < lines.length && !lines[index]!.trim().startsWith('```')) {
        codeLines.push(lines[index]!);
        index += 1;
      }
      index += 1;
      blocks.push(
        <pre key={`code-${index}`} className="lib-code-block">
          <code>{codeLines.join('\n')}</code>
        </pre>,
      );
      continue;
    }

    const headingMatch = line.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1]!.length;
      const content = renderInline(headingMatch[2]!.trim(), youtubeVideoId, onPageJump);
      const Tag = level === 1 ? 'h2' : level === 2 ? 'h3' : 'h4';
      blocks.push(<Tag key={`h-${index}`} dir="auto">{content}</Tag>);
      index += 1;
      continue;
    }

    if (line.includes('|') && index + 1 < lines.length && isTableSeparator(lines[index + 1]!)) {
      const headers = splitTableRow(line);
      index += 2;
      const rows: string[][] = [];
      while (index < lines.length && lines[index]!.includes('|') && lines[index]!.trim()) {
        rows.push(splitTableRow(lines[index]!));
        index += 1;
      }
      blocks.push(
        <div key={`tbl-${index}`} className="lib-table-wrap">
          <table className="lib-table">
            <thead>
              <tr>{headers.map((cell, cellIdx) => <th key={cellIdx} dir="auto">{renderInline(cell, youtubeVideoId, onPageJump)}</th>)}</tr>
            </thead>
            <tbody>
              {rows.map((row, rowIdx) => (
                <tr key={rowIdx}>
                  {headers.map((_, cellIdx) => (
                    <td key={cellIdx} dir="auto">{renderInline(row[cellIdx] ?? '', youtubeVideoId, onPageJump)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    if (/^>\s?/.test(line)) {
      const quoteLines: string[] = [];
      while (index < lines.length && /^>\s?/.test(lines[index]!)) {
        quoteLines.push(lines[index]!.replace(/^>\s?/, ''));
        index += 1;
      }
      blocks.push(
        <blockquote key={`q-${index}`} dir="auto">
          {renderInline(quoteLines.join(' '), youtubeVideoId, onPageJump)}
        </blockquote>,
      );
      continue;
    }

    if (/^\s*[-*•]\s+/.test(line)) {
      const items: string[] = [];
      while (index < lines.length && /^\s*[-*•]\s+/.test(lines[index]!)) {
        items.push(lines[index]!.replace(/^\s*[-*•]\s+/, ''));
        index += 1;
      }
      blocks.push(
        <ul key={`ul-${index}`}>
          {items.map((item, idx) => <li key={idx} dir="auto">{renderInline(item, youtubeVideoId, onPageJump)}</li>)}
        </ul>,
      );
      continue;
    }

    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items: string[] = [];
      while (index < lines.length && /^\s*\d+[.)]\s+/.test(lines[index]!)) {
        items.push(lines[index]!.replace(/^\s*\d+[.)]\s+/, ''));
        index += 1;
      }
      blocks.push(
        <ol key={`ol-${index}`}>
          {items.map((item, idx) => <li key={idx} dir="auto">{renderInline(item, youtubeVideoId, onPageJump)}</li>)}
        </ol>,
      );
      continue;
    }

    if (/^\s*---+\s*$/.test(line)) {
      blocks.push(<hr key={`hr-${index}`} />);
      index += 1;
      continue;
    }

    const paraLines: string[] = [];
    while (
      index < lines.length
      && lines[index]!.trim()
      && !lines[index]!.trim().startsWith('```')
      && !/^(#{1,4})\s+/.test(lines[index]!)
      && !/^>\s?/.test(lines[index]!)
      && !/^\s*[-*•]\s+/.test(lines[index]!)
      && !/^\s*\d+[.)]\s+/.test(lines[index]!)
    ) {
      paraLines.push(lines[index]!);
      index += 1;
    }
    blocks.push(
      <p key={`p-${index}`} dir="auto">
        {renderInline(paraLines.join(' '), youtubeVideoId, onPageJump)}
      </p>,
    );
  }

  return <div className="lib-markdown">{blocks}</div>;
}
