import { fitAll } from './fit';
import { loadSlideFonts } from './fonts';
import { frameHtml, type RenderOptions } from './render';
import type { Deck, ThemeId } from './schema';
import { SLIDES_CSS } from './themes';

/** Adds the slide stylesheet to the document (or a shadow root) once. */
export function ensureSlideStyles(root: Document | ShadowRoot = document): void {
  const host = root instanceof Document ? root.head : root;
  if (host.querySelector('style[data-nx-slides]')) return;
  const style = document.createElement('style');
  style.setAttribute('data-nx-slides', '');
  style.textContent = SLIDES_CSS;
  host.append(style);
}

/**
 * Draws one slide into `element` at `width` CSS pixels and fits its text once the deck's
 * fonts are in. Returns a promise that settles after the fit.
 */
export async function renderSlideInto(
  element: HTMLElement,
  deck: Deck,
  index: number,
  width: number,
  options: RenderOptions & { theme?: ThemeId } = {},
): Promise<void> {
  ensureSlideStyles(element.getRootNode() instanceof ShadowRoot ? (element.getRootNode() as ShadowRoot) : document);
  element.innerHTML = frameHtml(deck, index, width, options);
  const theme = options.theme ?? deck.theme;
  await loadSlideFonts(theme, deck.language);
  if (element.isConnected) fitAll(element);
}
