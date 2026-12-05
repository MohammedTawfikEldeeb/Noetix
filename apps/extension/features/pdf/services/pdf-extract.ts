import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { uploadedPdfId } from '../../../shared/utils/url';
import { readLocalPdfBytes } from './local-pdf.store';
import { MAX_PDF_BYTES, PdfAccessError, PdfReadError } from './pdf-access';
import { flattenOutline, isScannedPage, pageTextFromItems, type PdfOutlineEntry, type PdfTextItem, type RawOutlineNode } from '../utils/pdf-text';

/**
 * Reads a PDF in the side panel with pdf.js: the bytes come from IndexedDB (uploaded PDFs),
 * the web (with the site's host permission, so no CORS), or from this computer (with file access),
 * and the text is extracted page by page so page numbers survive into summaries and chat citations.
 */

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export { MAX_PDF_BYTES };
export const MAX_PDF_PAGES = 2_000;

export type ExtractedPdf = {
  fileSha256: string;
  pages: string[];
  outline: PdfOutlineEntry[];
  title: string | null;
  /** 1-based numbers of the pages that are only a picture, with no text to read. */
  scanned: number[];
};

async function readLocalFile(url: string): Promise<ArrayBuffer> {
  // fetch() does not support file: URLs; XHR does, for an extension with file access.
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open('GET', url);
    request.responseType = 'arraybuffer';
    request.onload = () => (request.response ? resolve(request.response as ArrayBuffer) : reject(new PdfReadError('Could not read this file.')));
    request.onerror = () => reject(new PdfAccessError('Chrome did not let Noetix read this file.', 'file'));
    request.send();
  });
}

/** The PDF's bytes, from IndexedDB (uploaded), the web, or this computer. */
export async function readPdfBytes(rawUrl: string): Promise<ArrayBuffer> {
  const localId = uploadedPdfId(rawUrl);
  if (localId) {
    const bytes = await readLocalPdfBytes(localId);
    if (!bytes) {
      throw new PdfReadError('This uploaded PDF is no longer stored on this device. Upload it again in Noetix Reader.');
    }
    return bytes;
  }
  const url = new URL(rawUrl);
  url.hash = '';
  if (url.protocol === 'file:') {
    if (!(await chrome.extension.isAllowedFileSchemeAccess())) {
      throw new PdfAccessError('Turn on “Allow access to file URLs” for Noetix to read PDFs from this computer.', 'file');
    }
    return readLocalFile(url.toString());
  }
  const response = await fetch(url.toString(), { credentials: 'include' });
  if (!response.ok) throw new PdfReadError(`Could not download this PDF (HTTP ${response.status}).`);
  const declared = Number(response.headers.get('content-length') || 0);
  if (declared > MAX_PDF_BYTES) throw new PdfReadError('This PDF is larger than 150 MB.');
  return response.arrayBuffer();
}

async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

type PdfDocument = Awaited<ReturnType<typeof pdfjs.getDocument>['promise']>;
const IMAGE_OPS = new Set<number>([pdfjs.OPS.paintImageXObject, pdfjs.OPS.paintInlineImageXObject, pdfjs.OPS.paintImageMaskXObject]);
/** The longest side of a page picture sent to be read: enough for small print. */
const SCAN_IMAGE_SIDE = 1754;

const assetUrl = (folder: string) => chrome.runtime.getURL(`/pdfjs/${folder}/` as never);

/** The same options as the reader: scans often need the image decoders (JPEG 2000, JBIG2). */
function openDocument(bytes: ArrayBuffer): Promise<PdfDocument> {
  return pdfjs.getDocument({
    data: new Uint8Array(bytes),
    cMapUrl: assetUrl('cmaps'), cMapPacked: true,
    standardFontDataUrl: assetUrl('standard_fonts'),
    wasmUrl: assetUrl('wasm'), useWasm: false,
  }).promise;
}

/** Opens the PDF again and hands back a way to draw one page as a base64 JPEG. */
export async function openScanRenderer(rawUrl: string): Promise<{ render: (pageNumber: number) => Promise<string>; close: () => void }> {
  const document = await openDocument(await readPdfBytes(rawUrl));
  return {
    close: () => void document.destroy(),
    render: async (pageNumber) => {
      const page = await document.getPage(pageNumber);
      const size = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: SCAN_IMAGE_SIDE / Math.max(size.width, size.height) });
      const canvas = window.document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      await page.render({ canvas, viewport }).promise;
      page.cleanup();
      return canvas.toDataURL('image/jpeg', 0.8).split(',')[1] ?? '';
    },
  };
}

type PdfOutlineItem = { title: string; dest: string | unknown[] | null; items: PdfOutlineItem[] };

async function resolveOutline(document: PdfDocument): Promise<PdfOutlineEntry[]> {
  const raw = (await document.getOutline().catch(() => null)) as PdfOutlineItem[] | null;
  if (!raw?.length) return [];
  const resolve = async (nodes: PdfOutlineItem[]): Promise<RawOutlineNode[]> => Promise.all(nodes.map(async (node) => {
    let page: number | null = null;
    try {
      const destination = typeof node.dest === 'string' ? await document.getDestination(node.dest) : node.dest;
      const target = Array.isArray(destination) ? destination[0] : null;
      if (target && typeof target === 'object') page = (await document.getPageIndex(target as Parameters<PdfDocument['getPageIndex']>[0])) + 1;
      else if (typeof target === 'number') page = target + 1;
    } catch { /* An outline entry pointing nowhere is skipped. */ }
    return { title: node.title, page, items: node.items?.length ? await resolve(node.items) : [] };
  }));
  return flattenOutline(await resolve(raw));
}

/** Downloads (or reads) the PDF and extracts its text page by page. */
export async function extractPdf(rawUrl: string, onProgress?: (done: number, total: number) => void): Promise<ExtractedPdf> {
  const bytes = await readPdfBytes(rawUrl);
  if (bytes.byteLength > MAX_PDF_BYTES) throw new PdfReadError('This PDF is larger than 150 MB.');
  const fileSha256 = await sha256Hex(bytes);
  // pdf.js takes ownership of the buffer it is given, so hashing happens first.
  const document = await openDocument(bytes).catch((error: unknown) => {
    const name = (error as { name?: string })?.name;
    throw new PdfReadError(name === 'PasswordException' ? 'This PDF is password-protected.' : 'This file could not be opened as a PDF.');
  });
  try {
    if (document.numPages > MAX_PDF_PAGES) throw new PdfReadError(`This PDF has ${document.numPages.toLocaleString()} pages; Noetix reads up to ${MAX_PDF_PAGES.toLocaleString()}.`);
    const pages: string[] = [];
    const scanned: number[] = [];
    for (let number = 1; number <= document.numPages; number += 1) {
      const page = await document.getPage(number);
      const content = await page.getTextContent();
      const text = pageTextFromItems(content.items as PdfTextItem[]);
      pages.push(text);
      // A short page is a scan only if it draws a picture; a blank page is just blank.
      if (isScannedPage(text, true) && (await page.getOperatorList()).fnArray.some((op) => IMAGE_OPS.has(op))) scanned.push(number);
      page.cleanup();
      if (number % 5 === 0 || number === document.numPages) onProgress?.(number, document.numPages);
    }
    const [outline, metadata] = await Promise.all([resolveOutline(document), document.getMetadata().catch(() => null)]);
    const title = ((metadata?.info as { Title?: string } | undefined)?.Title || '').trim() || null;
    return { fileSha256, pages, outline, title, scanned };
  } finally {
    void document.destroy();
  }
}
