/**
 * Pure helpers for PDF text: turning pdf.js text items into page text, flattening the
 * outline, sizing, and recognising page citations in answers.
 */

/** The subset of a pdf.js `TextItem` we read. */
export type PdfTextItem = { str?: string; hasEOL?: boolean };

export type PdfOutlineEntry = { title: string; page: number; depth: number };

/** Mirrors the backend: up to this many estimated tokens a PDF is read whole, like a webpage. */
export const PDF_SMALL_TOKENS = 6_000;

/** Page text from pdf.js items: line ends where the PDF has them, words kept apart. */
export function pageTextFromItems(items: readonly PdfTextItem[]): string {
  let text = '';
  for (const item of items) {
    const piece = item.str ?? '';
    if (piece) {
      const needsSpace = text && !/\s$/.test(text) && !/^\s/.test(piece);
      text += (needsSpace ? ' ' : '') + piece;
    }
    if (item.hasEOL) text += '\n';
  }
  return text
    .split('\n')
    .map((line) => line.replace(/[ \t ]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

/** Same estimate as the backend (`app/services/llm/budget.py`): ~4 chars/token Latin, ~2 otherwise. */
export function estimateTokens(text: string): number {
  let ascii = 0;
  for (let index = 0; index < text.length; index += 1) if (text.charCodeAt(index) < 128) ascii += 1;
  return Math.ceil(ascii / 4 + (text.length - ascii) / 2);
}

export function isSmallPdf(pages: readonly string[]): boolean {
  return estimateTokens(pages.join('\n\n')) <= PDF_SMALL_TOKENS;
}

/** A page number or a stamp is all the text a scanned page usually has. */
const SCANNED_PAGE_MAX_CHARS = 20;
/** Mirrors the backend: with less text than this in the whole file there is nothing to save. */
export const MIN_PDF_TEXT_CHARS = 80;
/** The most scanned pages read from one file. */
export const MAX_SCANNED_PAGES = 200;

export function isScannedPage(text: string, hasImage: boolean): boolean {
  return hasImage && text.replace(/\s/g, '').length < SCANNED_PAGE_MAX_CHARS;
}

export function hasEnoughText(pages: readonly string[]): boolean {
  return pages.reduce((total, page) => total + page.length, 0) >= MIN_PDF_TEXT_CHARS;
}

export type RawOutlineNode = { title?: string; page?: number | null; items?: RawOutlineNode[] };

/** Depth-first outline with resolved pages; entries without a page are dropped but their children kept. */
export function flattenOutline(nodes: readonly RawOutlineNode[], depth = 0, out: PdfOutlineEntry[] = []): PdfOutlineEntry[] {
  for (const node of nodes) {
    const title = (node.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
    if (title && typeof node.page === 'number' && node.page >= 1) out.push({ title, page: node.page, depth });
    if (node.items?.length) flattenOutline(node.items, depth + 1, out);
    if (out.length >= 2_000) break;
  }
  return out.slice(0, 2_000);
}

/** Compares text as the reader sees it: no spacing, hyphenation, ligature or case differences. */
const searchable = (text: string) => text.normalize('NFKC').replace(/[\s\u00ad-]+/g, '').toLowerCase();

/**
 * The 1-based page a selected passage comes from, or null. The viewer gives the extension
 * only the selected text, so the page is found by searching for it; a passage running onto
 * the next page is found by its opening.
 */
export function findPageOfText(pages: readonly string[], selected: string): number | null {
  const wanted = searchable(selected);
  if (!wanted) return null;
  const haystacks = pages.map(searchable);
  for (const needle of [wanted, wanted.slice(0, 40)]) {
    const index = haystacks.findIndex((page) => page.includes(needle));
    if (index >= 0) return index + 1;
  }
  return null;
}

/** `(p. 12)`, `(pp. 12–14)`, `(p. 3, 7)`: the citation forms the backend prompts ask for. */
export const PAGE_CITATION = /\((?:pp?|ص)\.?\s?\d{1,4}(?:\s?[–-]\s?\d{1,4})?(?:\s?[,،]\s?\d{1,4})*\)/;

/** The first page a citation points to, or null when it is not one. */
export function citationPage(text: string): number | null {
  if (!new RegExp(`^${PAGE_CITATION.source}$`).test(text)) return null;
  const page = Number(text.match(/\d{1,4}/)?.[0]);
  return Number.isFinite(page) && page >= 1 ? page : null;
}

/** The URL that opens the PDF viewer at `page`. */
export function urlAtPage(rawUrl: string, page: number): string {
  try {
    const url = new URL(rawUrl);
    url.hash = `page=${page}`;
    return url.toString();
  } catch {
    return rawUrl;
  }
}
