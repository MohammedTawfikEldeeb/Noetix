import { fitSlide } from './fit';
import { inlineFontCss, loadSlideFonts } from './fonts';
import { CANVAS, deckOpen, slideHtml } from './render';
import type { Deck, SlideSource } from './schema';
import { plain } from './text';
import { SLIDES_CSS } from './themes';
import { writePdf, type PdfLink, type PdfPage } from './pdf-writer';
import { writePptx } from './pptx-writer';

/**
 * A deck as a PDF, one 16:9 page per slide. The browser lays each slide out exactly as on
 * screen (fonts, Arabic shaping, the auto-fit), then it is drawn to an image through an SVG
 * `foreignObject`, and the timestamp chips stay clickable links.
 */

/** Pixels per canvas pixel: 1280×720 becomes 2240×1260 (about 170 dpi on a 13.3" page). */
const RESOLUTION = 1.75;
const JPEG_QUALITY = 0.86;

async function drawSlide(xhtml: string, fontCss: string, background: string): Promise<Uint8Array> {
  const { width, height } = CANVAS;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`
    + `<foreignObject x="0" y="0" width="${width}" height="${height}"><div xmlns="http://www.w3.org/1999/xhtml">`
    + `<style>${fontCss}${SLIDES_CSS}</style>${xhtml}</div></foreignObject></svg>`;
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * RESOLUTION);
  canvas.height = Math.round(height * RESOLUTION);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Could not draw the slide.');
  context.fillStyle = background || '#ffffff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY));
  if (!blob) throw new Error('Could not draw the slide.');
  return new Uint8Array(await blob.arrayBuffer());
}

function linksOf(slide: HTMLElement): PdfLink[] {
  const origin = slide.getBoundingClientRect();
  return Array.from(slide.querySelectorAll<HTMLAnchorElement>('a[href]')).flatMap((anchor) => {
    const rect = anchor.getBoundingClientRect();
    return rect.width && rect.height
      ? [{ x: rect.left - origin.left, y: rect.top - origin.top, width: rect.width, height: rect.height, url: anchor.href }]
      : [];
  });
}

export type DeckPdfOptions = {
  linkFor?: (src: SlideSource) => string | null;
  onProgress?: (done: number, total: number) => void;
};

/** Each slide drawn as an image with its link areas. Shared by the PDF and PowerPoint files. */
export async function renderDeckPages(deck: Deck, options: DeckPdfOptions = {}): Promise<PdfPage[]> {
  await loadSlideFonts(deck.theme, deck.language);
  const fontCss = await inlineFontCss(deck.theme, deck.language);
  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = `position:fixed;left:-40000px;top:0;width:${CANVAS.width}px;height:${CANVAS.height}px;overflow:hidden;pointer-events:none;`;
  const style = document.createElement('style');
  style.textContent = SLIDES_CSS;
  host.append(style);
  document.body.append(host);
  try {
    await document.fonts.ready;
    const pages: PdfPage[] = [];
    for (let index = 0; index < deck.slides.length; index += 1) {
      const wrapper = document.createElement('div');
      wrapper.innerHTML = `${deckOpen(deck)}${slideHtml(deck, index, { linkFor: options.linkFor })}</div>`;
      host.append(wrapper);
      const root = wrapper.firstElementChild as HTMLElement;
      const slide = root.querySelector<HTMLElement>('.nx-slide');
      if (!slide) continue;
      fitSlide(slide);
      const links = linksOf(slide);
      const background = getComputedStyle(slide).backgroundColor;
      const xhtml = new XMLSerializer().serializeToString(root);
      wrapper.remove();
      pages.push({
        jpeg: await drawSlide(xhtml, fontCss, background),
        pixelWidth: Math.round(CANVAS.width * RESOLUTION),
        pixelHeight: Math.round(CANVAS.height * RESOLUTION),
        links,
      });
      options.onProgress?.(index + 1, deck.slides.length);
    }
    return pages;
  } finally {
    host.remove();
  }
}

/** The PDF file of a deck. Runs in a page (it needs the DOM and a canvas). */
export async function deckPdfBlob(deck: Deck, options: DeckPdfOptions = {}): Promise<Blob> {
  const pages = await renderDeckPages(deck, options);
  return new Blob([writePdf({ title: plain(deck.title), layoutWidth: CANVAS.width, pages })], { type: 'application/pdf' });
}

/** The PowerPoint file of a deck: one picture per slide, with the timestamp chips still linked. */
export async function deckPptxBlob(deck: Deck, options: DeckPdfOptions = {}): Promise<Blob> {
  const pages = await renderDeckPages(deck, options);
  const bytes = writePptx({ title: plain(deck.title), layoutWidth: CANVAS.width, language: deck.language, pages, slideTitles: deck.slides.map((slide) => plain(deckSlideTitle(slide))) });
  return new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' });
}

function deckSlideTitle(slide: Deck['slides'][number]): string {
  const value = (slide as unknown as { title?: unknown }).title;
  return typeof value === 'string' ? value : '';
}

/** A file name for the deck's PDF. */
export function deckFileName(deck: Deck, extension = 'pdf'): string {
  const base = plain(deck.title).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Slides';
  return `${base}.${extension}`;
}
