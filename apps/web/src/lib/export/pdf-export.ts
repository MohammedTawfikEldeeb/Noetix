import interLatin from '@fontsource-variable/inter/files/inter-latin-wght-normal.woff2?url';
import interLatinExt from '@fontsource-variable/inter/files/inter-latin-ext-wght-normal.woff2?url';
import jakartaLatin from '@fontsource-variable/plus-jakarta-sans/files/plus-jakarta-sans-latin-wght-normal.woff2?url';
import jakartaLatinExt from '@fontsource-variable/plus-jakarta-sans/files/plus-jakarta-sans-latin-ext-wght-normal.woff2?url';
import { documentUnits, type DocumentTable, type DocumentUnit } from './document-html';
import type { ExportDocument } from './export-plan';
import { paginate, type Page } from './paginate';
import { writePdf, type PdfLink, type PdfPage } from './pdf-writer';

/**
 * PDF export, made in the panel and saved straight away.
 *
 * Each page is laid out by the browser itself, so every script Noetix writes in
 * (Arabic, Hindi, Japanese, …) is shaped exactly as in the panel, then drawn to an
 * image and placed on an A4 PDF page with its links kept clickable. Loaded only
 * when someone exports to PDF.
 */

// A4 at 96 px per inch.
const PAGE_WIDTH = 794;
const PAGE_HEIGHT = 1123;
const MARGIN_X = 64;
const MARGIN_TOP = 60;
const MARGIN_BOTTOM = 76;
const CONTENT_WIDTH = PAGE_WIDTH - 2 * MARGIN_X;
const CONTENT_HEIGHT = PAGE_HEIGHT - MARGIN_TOP - MARGIN_BOTTOM;
/** Pixels per layout pixel in the page images (about 190 dpi). */
const RESOLUTION = 2;
const JPEG_QUALITY = 0.82;

const SANS = 'Noetix Doc Sans';
const DISPLAY = 'Noetix Doc Display';
const LATIN = 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD';
const LATIN_EXT = 'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF';
const FONTS = [
  { family: SANS, url: interLatin, weight: '100 900', range: LATIN },
  { family: SANS, url: interLatinExt, weight: '100 900', range: LATIN_EXT },
  { family: DISPLAY, url: jakartaLatin, weight: '200 800', range: LATIN },
  { family: DISPLAY, url: jakartaLatinExt, weight: '200 800', range: LATIN_EXT },
];
// Scripts the bundled fonts do not cover use the system's own fonts.
const FALLBACK = `'Segoe UI', 'Noto Sans', 'Noto Sans Arabic', 'Nirmala UI', 'Noto Sans Devanagari', 'Yu Gothic UI', 'Hiragino Sans', 'Malgun Gothic', 'Apple SD Gothic Neo', 'Microsoft YaHei', 'PingFang SC', system-ui, sans-serif`;

const DOCUMENT_CSS = `
.nx-doc{font-family:'${SANS}',${FALLBACK};font-size:14px;line-height:1.6;color:#363832;text-rendering:optimizeLegibility;-webkit-font-smoothing:antialiased}
.nx-doc,.nx-doc *{box-sizing:border-box}
.nx-doc *{margin:0}
.nx-doc a{color:#2563eb;text-decoration:none}
.nx-doc strong{color:#1c1c19;font-weight:650}
.nx-doc code{padding:1px 4px;border-radius:4px;background:#f0ede8;font:12px Consolas,'Cascadia Mono',ui-monospace,monospace}
.nx-u{display:block}
.nx-cover{padding-bottom:20px;border-bottom:1px solid #e5e2dd}
.nx-kicker{padding-bottom:10px;color:#2563eb;font-size:10.5px;font-weight:700;letter-spacing:.12em;text-transform:uppercase}
.nx-title{padding-bottom:10px;color:#1c1c19;font-family:'${DISPLAY}','${SANS}',${FALLBACK};font-size:32px;font-weight:800;line-height:1.15;letter-spacing:-.02em}
.nx-meta{display:flex;flex-wrap:wrap;gap:8px;color:#73736d;font-size:12px}
.nx-h1{padding:30px 0 14px}
.nx-h1 h1{padding-bottom:7px;border-bottom:2px solid #1c1c19;color:#1c1c19;font-family:'${DISPLAY}','${SANS}',${FALLBACK};font-size:23px;font-weight:700;line-height:1.25;letter-spacing:-.015em}
.nx-h2{padding:20px 0 8px}
.nx-h2 h2{color:#1c1c19;font-family:'${DISPLAY}','${SANS}',${FALLBACK};font-size:17px;font-weight:700;line-height:1.3}
.nx-h3,.nx-h4{padding:14px 0 6px}
.nx-h3 h3,.nx-h4 h4{color:#1c1c19;font-size:14.5px;font-weight:600;line-height:1.35}
.nx-p{padding-bottom:10px}
.nx-li{display:flex;gap:8px;padding-block:2px 4px;padding-inline-start:6px}
.nx-mk{flex:none;min-width:12px;color:#73736d}
.nx-li p{min-width:0;flex:1}
.nx-l1{padding-inline-start:28px}
.nx-l2{padding-inline-start:50px}
.nx-l3,.nx-l4{padding-inline-start:72px}
.nx-li-more{padding-inline-start:26px}
.nx-q-first{padding-top:6px}
.nx-q-last{padding-bottom:12px}
.nx-qb{padding:4px 14px;border-inline-start:3px solid #2563eb;background:#f7f5f0}
.nx-q-first .nx-qb{padding-top:10px;border-start-end-radius:6px}
.nx-q-last .nx-qb{padding-bottom:10px;border-end-end-radius:6px}
.nx-hr{padding:10px 0 18px}
.nx-hr hr{border:0;border-top:1px solid #e5e2dd}
.nx-code{padding-bottom:12px}
.nx-code pre{padding:10px 12px;border-radius:6px;background:#f3f0ea;white-space:pre-wrap;overflow-wrap:anywhere;font:12px/1.5 Consolas,'Cascadia Mono',ui-monospace,monospace}
.nx-tablewrap{padding:6px 0 14px}
.nx-tablewrap table{width:100%;border-collapse:collapse;font-size:12.5px;line-height:1.5}
.nx-tablewrap th,.nx-tablewrap td{padding:6px 8px;border:1px solid #e5e2dd;text-align:start;vertical-align:top;overflow-wrap:anywhere}
.nx-tablewrap th{background:#f0ede8;color:#1c1c19;font-weight:600}
.nx-page{position:relative;width:${PAGE_WIDTH}px;height:${PAGE_HEIGHT}px;padding:${MARGIN_TOP}px ${MARGIN_X}px 0;overflow:hidden;background:#fff}
.nx-content{height:${CONTENT_HEIGHT}px;overflow:hidden}
.nx-content>.nx-h1:first-child{padding-top:0}
.nx-foot{position:absolute;left:${MARGIN_X}px;right:${MARGIN_X}px;bottom:34px;color:#a19e95;font-size:10.5px;letter-spacing:.04em;text-align:center}
`;

type LoadedFonts = { css: string };
let fontsLoading: Promise<LoadedFonts> | null = null;

async function dataUrl(url: string): Promise<string> {
  const blob = await (await fetch(url)).blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/**
 * The bundled fonts, both for measuring in this document and as data inside each page
 * image (an image cannot use this document's fonts). Loaded once per panel.
 */
function loadFonts(): Promise<LoadedFonts> {
  fontsLoading ??= (async () => {
    const faces = await Promise.all(FONTS.map(async (font) => ({ ...font, data: await dataUrl(font.url) })));
    await Promise.all(faces.map(async (font) => {
      const face = new FontFace(font.family, `url(${font.data})`, { weight: font.weight, unicodeRange: font.range });
      document.fonts.add(await face.load());
    }));
    const css = faces.map((font) => `@font-face{font-family:'${font.family}';font-weight:${font.weight};src:url(${font.data}) format('woff2');unicode-range:${font.range}}`).join('');
    return { css };
  })().catch((error) => {
    fontsLoading = null;
    throw error;
  });
  return fontsLoading;
}

/** Starts loading the fonts as soon as PDF is chosen, so the export itself is quick. */
export function preparePdfExport(): void {
  void loadFonts().catch(() => undefined);
}

function element(html: string): HTMLElement {
  const template = document.createElement('template');
  template.innerHTML = html.trim();
  return template.content.firstElementChild as HTMLElement;
}

/** An offscreen host, laid out but never seen, for measuring and drawing pages. */
function createHost(): HTMLElement {
  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = 'position:fixed;left:-40000px;top:0;visibility:hidden;pointer-events:none;';
  const style = document.createElement('style');
  style.textContent = DOCUMENT_CSS;
  host.append(style);
  document.body.append(host);
  return host;
}

type Measurement = { heights: number[]; columns: string[][]; overhead: number[] };

function measure(host: HTMLElement, units: readonly DocumentUnit[], tables: readonly DocumentTable[]): Measurement {
  const box = document.createElement('div');
  box.className = 'nx-doc';
  box.style.width = `${CONTENT_WIDTH}px`;
  host.append(box);
  const heights: number[] = new Array(units.length).fill(0);

  units.forEach((unit, index) => {
    if (unit.row) return;
    const node = element(unit.html);
    box.append(node);
    heights[index] = node.getBoundingClientRect().height;
  });

  // Tables: let the browser size the columns once, then fix them so every page's part lines up.
  const columns: string[][] = [];
  const overhead: number[] = [];
  tables.forEach((table, id) => {
    const rowIndexes = units.flatMap((unit, index) => (unit.row?.table === id ? [index] : []));
    const wrap = element(`<div class="nx-u nx-tablewrap"><table><thead>${table.header}</thead><tbody>${rowIndexes.map((index) => units[index]!.html).join('')}</tbody></table></div>`);
    box.append(wrap);
    const firstRow = wrap.querySelector('tr');
    const cells = [...(firstRow?.children ?? [])] as HTMLElement[];
    const total = cells.reduce((sum, cell) => sum + cell.getBoundingClientRect().width, 0) || 1;
    columns[id] = cells.map((cell) => `${((cell.getBoundingClientRect().width / total) * 100).toFixed(2)}%`);
    const tableElement = wrap.querySelector('table')!;
    tableElement.style.tableLayout = 'fixed';
    tableElement.prepend(element(`<colgroup>${columns[id]!.map((width) => `<col style="width:${width}" />`).join('')}</colgroup>`));
    const rows = [...wrap.querySelectorAll('tbody tr')] as HTMLElement[];
    let rowsHeight = 0;
    rows.forEach((row, index) => {
      const height = row.getBoundingClientRect().height;
      heights[rowIndexes[index]!] = height;
      rowsHeight += height;
    });
    overhead[id] = wrap.getBoundingClientRect().height - rowsHeight;
  });

  box.remove();
  return { heights, columns, overhead };
}

function tableHtml(table: DocumentTable, columns: readonly string[], rows: string): string {
  return `<div class="nx-u nx-tablewrap"><table style="table-layout:fixed"><colgroup>${columns.map((width) => `<col style="width:${width}" />`).join('')}</colgroup>`
    + `<thead>${table.header}</thead><tbody>${rows}</tbody></table></div>`;
}

function pageHtml(page: Page, units: readonly DocumentUnit[], tables: readonly DocumentTable[], columns: readonly string[][]): string {
  const parts: string[] = [];
  let rows: { table: number; html: string[] } | null = null;
  const flush = () => {
    if (rows) parts.push(tableHtml(tables[rows.table]!, columns[rows.table] ?? [], rows.html.join('')));
    rows = null;
  };
  for (const placed of page) {
    const unit = units[placed.index]!;
    if (placed.clip !== undefined) {
      flush();
      const inner = unit.row ? tableHtml(tables[unit.row.table]!, columns[unit.row.table] ?? [], unit.html) : unit.html;
      parts.push(`<div style="height:${placed.clip}px;overflow:hidden"><div style="margin-top:-${placed.offset ?? 0}px">${inner}</div></div>`);
      continue;
    }
    if (unit.row) {
      if (rows && rows.table !== unit.row.table) flush();
      rows ??= { table: unit.row.table, html: [] };
      rows.html.push(unit.html);
      continue;
    }
    flush();
    parts.push(unit.html);
  }
  flush();
  return parts.join('');
}

async function drawPage(xhtml: string, fontCss: string): Promise<PdfPage['jpeg']> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${PAGE_WIDTH}" height="${PAGE_HEIGHT}" viewBox="0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}">`
    + `<foreignObject x="0" y="0" width="${PAGE_WIDTH}" height="${PAGE_HEIGHT}"><div xmlns="http://www.w3.org/1999/xhtml">`
    + `<style>${fontCss}${DOCUMENT_CSS}</style>${xhtml}</div></foreignObject></svg>`;
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await image.decode();

  const canvas = document.createElement('canvas');
  canvas.width = PAGE_WIDTH * RESOLUTION;
  canvas.height = PAGE_HEIGHT * RESOLUTION;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Could not draw the PDF page.');
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY));
  if (!blob) throw new Error('Could not draw the PDF page.');
  return new Uint8Array(await blob.arrayBuffer());
}

function linksOf(page: HTMLElement): PdfLink[] {
  const origin = page.getBoundingClientRect();
  return [...page.querySelectorAll<HTMLAnchorElement>('a[href]')].flatMap((anchor) =>
    [...anchor.getClientRects()]
      .filter((rect) => rect.width > 0 && rect.height > 0 && rect.bottom > origin.top && rect.top < origin.bottom)
      .map((rect) => ({ x: rect.left - origin.left, y: rect.top - origin.top, width: rect.width, height: rect.height, url: anchor.href })));
}

/** The PDF file for one planned export document. */
export async function pdfDocumentBlob(document: ExportDocument): Promise<Blob> {
  const fonts = await loadFonts();
  const { units, tables } = documentUnits(document);
  const host = createHost();
  try {
    const { heights, columns, overhead } = measure(host, units, tables);
    const pages = paginate({ units, heights, tableOverhead: (table) => overhead[table] ?? 0 }, CONTENT_HEIGHT);
    const pdfPages: PdfPage[] = [];
    for (const [index, page] of pages.entries()) {
      const footer = pages.length > 1 ? `Noetix · ${index + 1} / ${pages.length}` : 'Noetix';
      const node = element(`<div class="nx-doc nx-page"><div class="nx-content">${pageHtml(page, units, tables, columns)}</div><div class="nx-foot">${footer}</div></div>`);
      host.append(node);
      const links = linksOf(node);
      const xhtml = new XMLSerializer().serializeToString(node);
      node.remove();
      pdfPages.push({ jpeg: await drawPage(xhtml, fonts.css), pixelWidth: PAGE_WIDTH * RESOLUTION, pixelHeight: PAGE_HEIGHT * RESOLUTION, links });
    }
    const bytes = writePdf({ title: document.title, layoutWidth: PAGE_WIDTH, pages: pdfPages });
    return new Blob([bytes], { type: 'application/pdf' });
  } finally {
    host.remove();
  }
}
