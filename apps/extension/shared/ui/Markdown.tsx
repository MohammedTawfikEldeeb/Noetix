import 'katex/dist/katex.min.css';
import { Children, isValidElement, type ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import rehypeKatex from 'rehype-katex';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import { PAGE_CITATION, citationPage } from '../../features/pdf/utils/pdf-text';

const STAMP = /\[?\(?\b((?:\d{1,2}:)?\d{1,2}:\d{2})\b\)?\]?/g;

function toSeconds(stamp: string): number {
  return stamp.split(':').map(Number).reduce((acc, part) => acc * 60 + part, 0);
}

/**
 * The AI writes LaTeX as \( … \) and \[ … \]; markdown would eat those backslashes. They become
 * $$ … $$ (a block when \[ starts a line). A single $ is never math, so prices like "$5" stay text.
 */
export function mathToDollars(text: string): string {
  return text
    .replace(/^([ \t]*)\\\[([\s\S]*?)\\\]/gm, (_m, indent: string, body: string) => {
      const lines = body.trim().split('\n').map((l) => indent + l.trim());
      return `${indent}$$\n${lines.join('\n')}\n${indent}$$`;
    })
    .replace(/\\\[([\s\S]*?)\\\]/g, (_m, body: string) => `$$${body.trim()}$$`)
    .replace(/\\\(([\s\S]*?)\\\)/g, (_m, body: string) => `$$${body.trim()}$$`);
}

function splitCitations(
  text: string,
  onJumpPage?: (page: number) => void,
  keyPrefix = '',
): ReactNode[] {
  if (!onJumpPage) return [text];
  const regex = new RegExp(PAGE_CITATION.source, 'g');
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(regex)) {
    const at = m.index ?? 0;
    if (at > last) out.push(text.slice(last, at));
    const page = citationPage(m[0]);
    if (page) {
      out.push(
        <button
          key={`${keyPrefix}p-${at}-${page}`}
          type="button"
          className="ts"
          dir="ltr"
          onClick={() => onJumpPage(page)}
        >
          {m[0].replace(/^\(|\)$/g, '')}
        </button>,
      );
    } else {
      out.push(m[0]);
    }
    last = at + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/** Turns "12:34" and "(p. 12)" in plain text into clickable seek/jump buttons. */
function withStamps(
  children: ReactNode,
  onSeek?: (seconds: number) => void,
  onJumpPage?: (page: number) => void,
): ReactNode {
  if (!onSeek && !onJumpPage) return children;
  return Children.map(children, (child) => {
    if (typeof child !== 'string') return isValidElement(child) ? child : child;
    if (!onSeek) return splitCitations(child, onJumpPage);
    const out: ReactNode[] = [];
    let last = 0;
    for (const m of child.matchAll(STAMP)) {
      const at = m.index ?? 0;
      if (at > last) out.push(...splitCitations(child.slice(last, at), onJumpPage, `${at}-`));
      const stamp = m[1]!;
      out.push(
        <button key={`${at}-${stamp}`} type="button" className="ts" onClick={() => onSeek(toSeconds(stamp))}>
          {stamp}
        </button>,
      );
      last = at + m[0].length;
    }
    if (last < child.length) out.push(...splitCitations(child.slice(last), onJumpPage, `${last}-`));
    return out;
  });
}

export function Markdown({
  text,
  onSeek,
  onJumpPage,
}: {
  text: string;
  onSeek?: (seconds: number) => void;
  onJumpPage?: (page: number) => void;
}) {
  return (
    <div className="md" dir="auto">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, [remarkMath, { singleDollarTextMath: false }]]}
        rehypePlugins={[[rehypeKatex, { throwOnError: false, strict: false }]]}
        components={{
          // Each block finds its own direction, so Arabic reads right-to-left (with its list numbers
          // on the right) and an English line inside it stays left-to-right.
          p: ({ children }) => <p dir="auto">{withStamps(children, onSeek, onJumpPage)}</p>,
          li: ({ children }) => <li dir="auto">{withStamps(children, onSeek, onJumpPage)}</li>,
          ul: ({ children }) => <ul dir="auto">{children}</ul>,
          ol: ({ children, start }) => <ol dir="auto" start={start}>{children}</ol>,
          h1: ({ children }) => <h1 dir="auto">{children}</h1>,
          h2: ({ children }) => <h2 dir="auto">{children}</h2>,
          h3: ({ children }) => <h3 dir="auto">{children}</h3>,
          h4: ({ children }) => <h4 dir="auto">{children}</h4>,
          blockquote: ({ children }) => <blockquote dir="auto">{children}</blockquote>,
          table: ({ children }) => (
            <div className="tbl">
              <table>{children}</table>
            </div>
          ),
          td: ({ children, style }) => <td style={style} dir="auto">{withStamps(children, onSeek, onJumpPage)}</td>,
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel="noreferrer">
              {children}
            </a>
          ),
        }}
      >
        {mathToDollars(text)}
      </ReactMarkdown>
    </div>
  );
}
