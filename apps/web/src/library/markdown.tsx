import { Children, useMemo, type ReactNode } from 'react';
import Markdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';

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

// Timestamps and page citations are the only inline syntax Markdown does not know.
const SOURCE_TOKEN = /(【\d{1,3}:\d{2}(?::\d{2})?】|\[\d{1,3}:\d{2}(?::\d{2})?\]|\((?:pp?|ص)\.?\s?\d{1,4}(?:\s?[–-]\s?\d{1,4})?(?:\s?[,،]\s?\d{1,4})*\)|\u2028)/g;
/** Raw HTML is never rendered, but models put <br> inside table cells; it becomes a real break. */
const BREAK = '\u2028';

function renderSourceTokens(text: string, key: string, youtubeVideoId?: string | null, onPageJump?: (page: number) => void): ReactNode[] {
  return text.split(SOURCE_TOKEN).filter(Boolean).map((part, index) => {
    const partKey = `${key}-${index}`;
    if (part === BREAK) return <br key={partKey} />;
    if (/^[【[]\d/.test(part)) {
      const seconds = parseTimestampSeconds(part);
      const label = part.slice(1, -1);
      if (seconds !== null && youtubeVideoId) {
        return (
          <a key={partKey} href={`https://www.youtube.com/watch?v=${encodeURIComponent(youtubeVideoId)}&t=${seconds}s`} target="_blank" rel="noreferrer" className="lib-ts-pill">
            {label}
          </a>
        );
      }
      return <span key={partKey} className="lib-ts-pill static">{label}</span>;
    }
    if (/^\((?:pp?|ص)\.?\s?\d/.test(part)) {
      const page = onPageJump ? parseCitationPage(part) : null;
      if (page !== null && onPageJump) {
        return <button type="button" key={partKey} className="lib-page-pill is-clickable" onClick={() => onPageJump(page)}>{part}</button>;
      }
      return <span key={partKey} className="lib-page-pill">{part}</span>;
    }
    return part;
  });
}

/** Model output tidied so CommonMark reads it the way the model meant it. */
export function normalizeMarkdown(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/<br\s*\/?>/gi, BREAK)
    // "•" is not a Markdown bullet, but models use it as one.
    .replace(/^(\s*)•\s+/gm, '$1- ');
}

const REMARK_PLUGINS = [remarkGfm];
// Images could load trackers from anywhere; answers never need them.
const DISALLOWED = ['img'];

/**
 * Renders model Markdown (CommonMark + GitHub tables, task lists, strikethrough) with no raw
 * HTML, unsafe URLs stripped, automatic RTL direction, clickable YouTube timestamps and PDF
 * page citation pills.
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
  const components = useMemo<Components>(() => {
    const withTokens = (children: ReactNode, key: string): ReactNode =>
      Children.map(children, (child, index) => (typeof child === 'string' ? renderSourceTokens(child, `${key}-${index}`, youtubeVideoId, onPageJump) : child));
    return {
      h1: ({ children }) => <h2 dir="auto">{withTokens(children, 'h1')}</h2>,
      h2: ({ children }) => <h3 dir="auto">{withTokens(children, 'h2')}</h3>,
      h3: ({ children }) => <h4 dir="auto">{withTokens(children, 'h3')}</h4>,
      h4: ({ children }) => <h4 dir="auto">{withTokens(children, 'h4')}</h4>,
      h5: ({ children }) => <h4 dir="auto">{withTokens(children, 'h5')}</h4>,
      h6: ({ children }) => <h4 dir="auto">{withTokens(children, 'h6')}</h4>,
      p: ({ children }) => <p dir="auto">{withTokens(children, 'p')}</p>,
      li: ({ children }) => <li dir="auto">{withTokens(children, 'li')}</li>,
      strong: ({ children }) => <strong>{withTokens(children, 'b')}</strong>,
      em: ({ children }) => <em>{withTokens(children, 'i')}</em>,
      blockquote: ({ children }) => <blockquote dir="auto">{children}</blockquote>,
      pre: ({ children }) => <pre className="lib-code-block" dir="ltr">{children}</pre>,
      a: ({ children, href }) => <a href={href} target="_blank" rel="noopener noreferrer" className="lib-inline-link">{children}</a>,
      table: ({ children }) => <div className="lib-table-wrap"><table className="lib-table">{children}</table></div>,
      th: ({ children, style }) => <th dir="auto" style={style}>{withTokens(children, 'th')}</th>,
      td: ({ children, style }) => <td dir="auto" style={style}>{withTokens(children, 'td')}</td>,
    };
  }, [youtubeVideoId, onPageJump]);

  return (
    <div className="lib-markdown">
      <Markdown remarkPlugins={REMARK_PLUGINS} components={components} disallowedElements={DISALLOWED} unwrapDisallowed skipHtml>
        {normalizeMarkdown(text)}
      </Markdown>
    </div>
  );
}
