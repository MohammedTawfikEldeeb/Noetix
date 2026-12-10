/**
 * Noetix slides: the deck schema, the renderer, the six themes, the auto-fit, editing helpers
 * and the PDF export. Plain TypeScript with no dependencies, shared by the extension and the
 * website through the `@noetix/slides` alias. DOM-only parts (`dom`, `fit`, `fonts`, `pdf`)
 * run only in a page.
 */
export * from './schema';
export { normalizeDeck, normalizeSlide } from './normalize';
export { CANVAS, deckOpen, frameHtml, slideHtml, type RenderOptions } from './render';
export { SLIDES_CSS } from './themes';
export { esc, plain, rich, text } from './text';
export { iconSvg } from './icons';
export { fitAll, fitSlide, type FitResult } from './fit';
export { SLIDE_FONT_KEYS, configureSlideFonts, fontKeysFor, inlineFontCss, loadSlideFonts, type SlideFontKey, type SlideFontUrls } from './fonts';
export { findInDeck, getField, isMultilineField, replaceInDeck, setField, textFields, type FindOptions } from './edit';
export { ensureSlideStyles, renderSlideInto } from './dom';
export { previewDeck } from './preview';
export { deckFileName, deckPdfBlob, deckPptxBlob, type DeckPdfOptions } from './pdf';
export { SLIDE_POINTS, writePdf, type PdfLink, type PdfPage } from './pdf-writer';
