import type { BlockContent, DefinitionContent, List, PhrasingContent, RootContent, Table } from 'mdast';
import type { ExportDocument } from './export-plan';
import { isRightToLeft, parseExportMarkdown, plainText, safeLink } from './markdown-ast';

/**
 * A planned PDF document as a flat list of blocks ("units") that can each sit on a
 * page by themselves: the cover, a heading, a paragraph, one list item, one line of
 * a quote, one table row. Paging then only has to decide where each unit goes.
 *
 * Units carry no vertical margins (spacing is padding), so a page's height is the
 * sum of its units' heights.
 */

export type DocumentUnit = {
  html: string;
  /** Starts a new page (every section after the first). */
  breakBefore?: boolean;
  /** Must not be the last unit on a page (headings, a quote's title line). */
  keepWithNext?: boolean;
  /** Rows of one table are drawn together under a repeated header row. */
  row?: { table: number };
};

export type DocumentTable = { header: string; columns: number };

export type DocumentUnits = { units: DocumentUnit[]; tables: DocumentTable[] };

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (char) => ESCAPES[char]!);

function inline(nodes: readonly PhrasingContent[], inLink = false): string {
  return nodes.map((node) => {
    switch (node.type) {
      case 'text': return escapeHtml(node.value);
      case 'inlineCode': return `<code>${escapeHtml(node.value)}</code>`;
      case 'strong': return `<strong>${inline(node.children, inLink)}</strong>`;
      case 'emphasis': return `<em>${inline(node.children, inLink)}</em>`;
      case 'delete': return `<s>${inline(node.children, inLink)}</s>`;
      case 'break': return '<br />';
      case 'link': {
        const url = safeLink(node.url);
        return url && !inLink ? `<a href="${escapeHtml(url)}">${inline(node.children, true)}</a>` : inline(node.children, inLink);
      }
      default: return 'value' in node && typeof node.value === 'string' ? escapeHtml(node.value) : '';
    }
  }).join('');
}

const dir = (text: string) => (isRightToLeft(text) ? 'rtl' : 'ltr');

type Context = { quote: number; listLevel: number; sections: number; tableCount: number; tables: DocumentTable[] };

function blocks(nodes: readonly (RootContent | BlockContent | DefinitionContent)[], context: Context): DocumentUnit[] {
  return nodes.flatMap((node): DocumentUnit[] => {
    switch (node.type) {
      case 'heading': {
        const level = Math.min(node.depth, 4);
        const breakBefore = level === 1 && context.sections > 0;
        if (level === 1) context.sections += 1;
        return [{ html: `<div class="nx-u nx-h${level}"><h${level} dir="${dir(plainText(node.children))}">${inline(node.children)}</h${level}></div>`, breakBefore, keepWithNext: true }];
      }
      case 'paragraph': {
        const html = `<p dir="${dir(plainText(node.children))}">${inline(node.children)}</p>`;
        return [{ html: context.quote ? `<div class="nx-u nx-q"><div class="nx-qb">${html}</div></div>` : `<div class="nx-u nx-p">${html}</div>` }];
      }
      case 'blockquote': {
        const inner = blocks(node.children, { ...context, quote: context.quote + 1 });
        const quoteUnits = inner.filter((unit) => unit.html.includes('nx-q'));
        // The first and last line of a quote get the box's top and bottom edges.
        if (quoteUnits[0]) quoteUnits[0].html = quoteUnits[0].html.replace('nx-u nx-q', 'nx-u nx-q nx-q-first');
        const last = quoteUnits[quoteUnits.length - 1];
        if (last) last.html = last.html.replace(/nx-u nx-q( nx-q-first)?/, (match) => `${match} nx-q-last`);
        // A quote that opens with a bold title line keeps it with what follows.
        const first = node.children[0];
        if (inner[0] && first?.type === 'paragraph' && first.children.length === 1 && first.children[0]!.type === 'strong') inner[0].keepWithNext = true;
        return inner;
      }
      case 'list':
        return list(node, context);
      case 'thematicBreak':
        return [{ html: '<div class="nx-u nx-hr"><hr /></div>' }];
      case 'code':
        return [{ html: `<div class="nx-u nx-code"><pre dir="ltr">${escapeHtml(node.value)}</pre></div>` }];
      case 'table':
        return table(node, context);
      default:
        return [];
    }
  });
}

function list(node: List, context: Context): DocumentUnit[] {
  const level = context.listLevel;
  let number = node.start ?? 1;
  return node.children.flatMap((item) => {
    const marker = node.ordered ? `${number++}.` : level % 2 ? '◦' : '•';
    return item.children.flatMap((child, index): DocumentUnit[] => {
      if (child.type === 'list') return list(child, { ...context, listLevel: level + 1 });
      if (index === 0 && child.type === 'paragraph') {
        const text = plainText(child.children);
        return [{ html: `<div class="nx-u nx-li nx-l${Math.min(level, 4)}" dir="${dir(text)}"><span class="nx-mk">${marker}</span><p dir="${dir(text)}">${inline(child.children)}</p></div>` }];
      }
      return blocks([child], context).map((unit) => ({ ...unit, html: unit.html.replace('class="nx-u ', `class="nx-u nx-li-more nx-l${Math.min(level, 4)} `) }));
    });
  });
}

function table(node: Table, context: Context): DocumentUnit[] {
  const id = context.tableCount++;
  const [head, ...rows] = node.children;
  const cell = (tag: 'th' | 'td', children: readonly PhrasingContent[]) => `<${tag} dir="${dir(plainText(children))}">${inline(children)}</${tag}>`;
  const columns = Math.max(1, ...node.children.map((row) => row.children.length));
  context.tables[id] = { header: head ? `<tr>${head.children.map((item) => cell('th', item.children)).join('')}</tr>` : '', columns };
  return rows.map((row) => ({ html: `<tr>${row.children.map((item) => cell('td', item.children)).join('')}</tr>`, row: { table: id } }));
}

function cover(document: ExportDocument): DocumentUnit {
  const info = document.cover;
  if (!info) return { html: `<div class="nx-u nx-cover"><h1 class="nx-title" dir="${dir(document.title)}">${escapeHtml(document.title)}</h1></div>` };
  const date = new Date(info.exportedAt).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
  const source = info.source.url ? `<a href="${escapeHtml(info.source.url)}">${escapeHtml(info.source.label)}</a>` : `<span>${escapeHtml(info.source.label)}</span>`;
  return {
    html: `<div class="nx-u nx-cover"><div class="nx-kicker">Noetix · ${escapeHtml(info.section)}</div>`
      + `<h1 class="nx-title" dir="${dir(info.title)}">${escapeHtml(info.title)}</h1>`
      + `<div class="nx-meta">${source}<span>·</span><span>Exported ${escapeHtml(date)}</span></div></div>`,
  };
}

export function documentUnits(document: ExportDocument): DocumentUnits {
  const context: Context = { quote: 0, listLevel: 0, sections: 0, tableCount: 0, tables: [] };
  const body = blocks(parseExportMarkdown(document.content).children, context);
  return { units: [cover(document), ...body], tables: context.tables };
}
