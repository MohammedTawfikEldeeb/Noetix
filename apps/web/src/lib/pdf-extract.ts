import * as pdfjs from 'pdfjs-dist';
import { fixVisualArabic } from './rtl-text';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export const MAX_PDF_PAGES = 2_000;

export type PdfOutlineEntry = { title: string; page: number; depth: number };

type PdfTextItem = { str?: string; hasEOL?: boolean };
type PdfDocument = Awaited<ReturnType<typeof pdfjs.getDocument>['promise']>;
type PdfOutlineItem = { title: string; dest: string | unknown[] | null; items: PdfOutlineItem[] };
type RawOutlineNode = { title?: string; page?: number | null; items?: RawOutlineNode[] };

function pageTextFromItems(items: readonly PdfTextItem[]): string {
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
    .map((line) => line.replace(/[ \t\u00a0]+/g, ' ').trim())
    .filter(Boolean)
    .map(fixVisualArabic)
    .join('\n');
}

function flattenOutline(nodes: readonly RawOutlineNode[], depth = 0, out: PdfOutlineEntry[] = []): PdfOutlineEntry[] {
  for (const node of nodes) {
    const title = (node.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
    if (title && typeof node.page === 'number' && node.page >= 1) out.push({ title, page: node.page, depth });
    if (node.items?.length) flattenOutline(node.items, depth + 1, out);
    if (out.length >= 2_000) break;
  }
  return out.slice(0, 2_000);
}

async function resolveOutline(document: PdfDocument): Promise<PdfOutlineEntry[]> {
  const raw = (await document.getOutline().catch(() => null)) as PdfOutlineItem[] | null;
  if (!raw?.length) return [];
  const resolve = async (nodes: PdfOutlineItem[]): Promise<RawOutlineNode[]> =>
    Promise.all(
      nodes.map(async (node) => {
        let page: number | null = null;
        try {
          const destination = typeof node.dest === 'string' ? await document.getDestination(node.dest) : node.dest;
          const target = Array.isArray(destination) ? destination[0] : null;
          if (target && typeof target === 'object') {
            page = (await document.getPageIndex(target as Parameters<PdfDocument['getPageIndex']>[0])) + 1;
          } else if (typeof target === 'number') {
            page = target + 1;
          }
        } catch {
          /* Skip broken outline entry. */
        }
        return { title: node.title, page, items: node.items?.length ? await resolve(node.items) : [] };
      }),
    );
  return flattenOutline(await resolve(raw));
}

export async function extractWebPdf(
  bytes: ArrayBuffer,
  onProgress?: (done: number, total: number) => void,
): Promise<{ pages: string[]; outline: PdfOutlineEntry[]; title: string | null }> {
  const document = await pdfjs
    .getDocument({
      data: new Uint8Array(bytes.slice(0)),
      cMapUrl: '/pdfjs/cmaps/',
      cMapPacked: true,
      standardFontDataUrl: '/pdfjs/standard_fonts/',
      useWasm: false,
    })
    .promise.catch((error: unknown) => {
      const name = (error as { name?: string })?.name;
      throw new Error(name === 'PasswordException' ? 'This PDF is password-protected.' : 'This file could not be opened as a PDF.');
    });

  try {
    if (document.numPages > MAX_PDF_PAGES) {
      throw new Error(`This PDF has ${document.numPages.toLocaleString()} pages; Noetix reads up to ${MAX_PDF_PAGES.toLocaleString()}.`);
    }
    const pages: string[] = [];
    for (let number = 1; number <= document.numPages; number += 1) {
      const page = await document.getPage(number);
      const content = await page.getTextContent();
      pages.push(pageTextFromItems(content.items as PdfTextItem[]));
      page.cleanup();
      if (number % 5 === 0 || number === document.numPages) onProgress?.(number, document.numPages);
    }
    const [outline, metadata] = await Promise.all([resolveOutline(document), document.getMetadata().catch(() => null)]);
    const title = ((metadata?.info as { Title?: string } | undefined)?.Title || '').trim() || null;
    return { pages, outline, title };
  } finally {
    void document.destroy();
  }
}
