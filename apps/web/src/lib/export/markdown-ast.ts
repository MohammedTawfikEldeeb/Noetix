import type { PhrasingContent, Root } from 'mdast';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import { unified } from 'unified';

/**
 * Markdown parsing shared by the formatted exports (PDF, Word): the same remark + GFM
 * grammar the panel uses, so a document has exactly the structure the panel shows.
 */

export function parseExportMarkdown(markdown: string): Root {
  return unified().use(remarkParse).use(remarkGfm).parse(markdown);
}

export const RTL_CHAR = /[֐-ࣿיִ-﷿ﹰ-﻿]/;
const STRONG_CHAR = /[\p{L}]/u;

/** Same rule as `dir="auto"`: the first letter decides the direction. */
export function isRightToLeft(text: string): boolean {
  for (const char of text) {
    if (STRONG_CHAR.test(char)) return RTL_CHAR.test(char);
  }
  return false;
}

export function plainText(nodes: readonly PhrasingContent[]): string {
  return nodes.map((node) => {
    if (node.type === 'text' || node.type === 'inlineCode') return node.value;
    if (node.type === 'break') return '\n';
    return 'children' in node ? plainText(node.children as PhrasingContent[]) : '';
  }).join('');
}

/** Only web and mail links are kept as links; anything else stays as its text. */
export function safeLink(url: string): string | undefined {
  return /^(https?:|mailto:)/i.test(url) ? url : undefined;
}
