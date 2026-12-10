import type { ThemeId } from './schema';

/**
 * The slide fonts are bundled with each app (the `@fontsource` packages), never loaded from
 * a font service: the extension must not call third parties, and the PDF export needs the
 * font files themselves. Each app imports the files with `?url` and hands the URLs to
 * `configureSlideFonts`; this module loads only what a theme and language need.
 *
 * Families carry an `NX` prefix so slides never depend on a font the page happens to load.
 */

const LATIN = 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD';
const LATIN_EXT = 'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF';
const ARABIC = 'U+0600-06FF,U+0750-077F,U+0870-088E,U+0890-0891,U+0897-08E1,U+08E3-08FF,U+200C-200E,U+2010-2011,U+204F,U+2E41,U+FB50-FDFF,U+FE70-FE74,U+FE76-FEFC';

/** Every font file the slides use; each app provides a URL for each key. */
export const SLIDE_FONT_KEYS = [
  'inter-latin', 'inter-latin-ext',
  'jakarta-latin', 'jakarta-latin-ext',
  'mono-latin', 'mono-latin-ext',
  'newsreader-latin', 'newsreader-latin-ext', 'newsreader-latin-italic', 'newsreader-latin-ext-italic',
  'caveat-latin', 'caveat-latin-ext',
  'plex-arabic-400', 'plex-arabic-500', 'plex-arabic-600', 'plex-arabic-700',
  'naskh-arabic', 'cairo-arabic', 'ruqaa-arabic-400', 'ruqaa-arabic-700',
] as const;
export type SlideFontKey = (typeof SLIDE_FONT_KEYS)[number];
export type SlideFontUrls = Record<SlideFontKey, string>;

type Face = { family: string; weight: string; style: 'normal' | 'italic'; range: string };

const FACES: Record<SlideFontKey, Face> = {
  'inter-latin': { family: 'NX Inter', weight: '100 900', style: 'normal', range: LATIN },
  'inter-latin-ext': { family: 'NX Inter', weight: '100 900', style: 'normal', range: LATIN_EXT },
  'jakarta-latin': { family: 'NX Jakarta', weight: '200 800', style: 'normal', range: LATIN },
  'jakarta-latin-ext': { family: 'NX Jakarta', weight: '200 800', style: 'normal', range: LATIN_EXT },
  'mono-latin': { family: 'NX Mono', weight: '100 800', style: 'normal', range: LATIN },
  'mono-latin-ext': { family: 'NX Mono', weight: '100 800', style: 'normal', range: LATIN_EXT },
  'newsreader-latin': { family: 'NX Newsreader', weight: '200 800', style: 'normal', range: LATIN },
  'newsreader-latin-ext': { family: 'NX Newsreader', weight: '200 800', style: 'normal', range: LATIN_EXT },
  'newsreader-latin-italic': { family: 'NX Newsreader', weight: '200 800', style: 'italic', range: LATIN },
  'newsreader-latin-ext-italic': { family: 'NX Newsreader', weight: '200 800', style: 'italic', range: LATIN_EXT },
  'caveat-latin': { family: 'NX Caveat', weight: '400 700', style: 'normal', range: LATIN },
  'caveat-latin-ext': { family: 'NX Caveat', weight: '400 700', style: 'normal', range: LATIN_EXT },
  'plex-arabic-400': { family: 'NX Plex Arabic', weight: '400', style: 'normal', range: ARABIC },
  'plex-arabic-500': { family: 'NX Plex Arabic', weight: '500', style: 'normal', range: ARABIC },
  'plex-arabic-600': { family: 'NX Plex Arabic', weight: '600', style: 'normal', range: ARABIC },
  'plex-arabic-700': { family: 'NX Plex Arabic', weight: '700 900', style: 'normal', range: ARABIC },
  'naskh-arabic': { family: 'NX Naskh', weight: '400 700', style: 'normal', range: ARABIC },
  'cairo-arabic': { family: 'NX Cairo', weight: '200 1000', style: 'normal', range: ARABIC },
  'ruqaa-arabic-400': { family: 'NX Ruqaa', weight: '400 500', style: 'normal', range: ARABIC },
  'ruqaa-arabic-700': { family: 'NX Ruqaa', weight: '600 900', style: 'normal', range: ARABIC },
};

const COMMON: SlideFontKey[] = ['inter-latin', 'inter-latin-ext', 'mono-latin', 'mono-latin-ext'];
const PLEX: SlideFontKey[] = ['plex-arabic-400', 'plex-arabic-500', 'plex-arabic-600', 'plex-arabic-700'];
const LATIN_BY_THEME: Record<ThemeId, SlideFontKey[]> = {
  aurora: ['jakarta-latin', 'jakarta-latin-ext'],
  editorial: ['newsreader-latin', 'newsreader-latin-ext', 'newsreader-latin-italic', 'newsreader-latin-ext-italic'],
  bold: ['jakarta-latin', 'jakarta-latin-ext'],
  swiss: [],
  sunset: ['jakarta-latin', 'jakarta-latin-ext'],
  notebook: ['caveat-latin', 'caveat-latin-ext'],
  forest: ['newsreader-latin', 'newsreader-latin-ext', 'newsreader-latin-italic', 'newsreader-latin-ext-italic'],
  ocean: ['jakarta-latin', 'jakarta-latin-ext'],
  terminal: [],
  royal: ['newsreader-latin', 'newsreader-latin-ext', 'newsreader-latin-italic', 'newsreader-latin-ext-italic'],
};
const ARABIC_BY_THEME: Record<ThemeId, SlideFontKey[]> = {
  aurora: [],
  editorial: ['naskh-arabic'],
  bold: [],
  swiss: [],
  sunset: ['cairo-arabic'],
  notebook: ['ruqaa-arabic-400', 'ruqaa-arabic-700'],
  forest: ['naskh-arabic'],
  ocean: ['cairo-arabic'],
  terminal: [],
  royal: ['naskh-arabic'],
};

/** The font files one theme needs in one language. Latin is always included: decks quote code and names. */
export function fontKeysFor(theme: ThemeId, language: string): SlideFontKey[] {
  const keys = [...COMMON, ...LATIN_BY_THEME[theme]];
  if (/^ar(-|$)/i.test(language)) keys.push(...PLEX, ...ARABIC_BY_THEME[theme]);
  return keys;
}

let urls: SlideFontUrls | null = null;

/** Called once by each app with the URLs of its bundled font files. */
export function configureSlideFonts(fontUrls: SlideFontUrls): void {
  urls = fontUrls;
}

const loaded = new Map<SlideFontKey, Promise<void>>();

/**
 * Loads the fonts a deck needs into this document, so slides draw in their real fonts and the
 * auto-fit measures the right widths. Safe to call repeatedly; failures leave the fallbacks.
 */
export async function loadSlideFonts(theme: ThemeId, language: string): Promise<void> {
  if (!urls || typeof document === 'undefined' || typeof FontFace === 'undefined') return;
  const fontUrls = urls;
  await Promise.all(fontKeysFor(theme, language).map((key) => {
    let pending = loaded.get(key);
    if (!pending) {
      const face = FACES[key];
      pending = new FontFace(face.family, `url(${fontUrls[key]}) format('woff2')`, { weight: face.weight, style: face.style, unicodeRange: face.range })
        .load()
        .then((font) => { document.fonts.add(font); })
        .catch(() => { loaded.delete(key); });
      loaded.set(key, pending);
    }
    return pending;
  }));
}

const dataUrls = new Map<SlideFontKey, Promise<string>>();

async function asDataUrl(url: string): Promise<string> {
  const blob = await (await fetch(url)).blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/**
 * `@font-face` rules with the font files inlined, for a page image: an SVG drawn to a canvas
 * cannot load anything from outside itself.
 */
export async function inlineFontCss(theme: ThemeId, language: string): Promise<string> {
  if (!urls) return '';
  const fontUrls = urls;
  const rules = await Promise.all(fontKeysFor(theme, language).map(async (key) => {
    let pending = dataUrls.get(key);
    if (!pending) {
      pending = asDataUrl(fontUrls[key]);
      pending.catch(() => dataUrls.delete(key));
      dataUrls.set(key, pending);
    }
    const face = FACES[key];
    try {
      return `@font-face{font-family:'${face.family}';font-weight:${face.weight};font-style:${face.style};src:url(${await pending}) format('woff2');unicode-range:${face.range}}`;
    } catch {
      return '';
    }
  }));
  return rules.join('');
}
