import interLatin from '@fontsource-variable/inter/files/inter-latin-wght-normal.woff2?url';
import interLatinExt from '@fontsource-variable/inter/files/inter-latin-ext-wght-normal.woff2?url';
import jakartaLatin from '@fontsource-variable/plus-jakarta-sans/files/plus-jakarta-sans-latin-wght-normal.woff2?url';
import jakartaLatinExt from '@fontsource-variable/plus-jakarta-sans/files/plus-jakarta-sans-latin-ext-wght-normal.woff2?url';
import monoLatin from '@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2?url';
import monoLatinExt from '@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-ext-wght-normal.woff2?url';
import newsreaderLatin from '@fontsource-variable/newsreader/files/newsreader-latin-wght-normal.woff2?url';
import newsreaderLatinExt from '@fontsource-variable/newsreader/files/newsreader-latin-ext-wght-normal.woff2?url';
import newsreaderLatinItalic from '@fontsource-variable/newsreader/files/newsreader-latin-wght-italic.woff2?url';
import newsreaderLatinExtItalic from '@fontsource-variable/newsreader/files/newsreader-latin-ext-wght-italic.woff2?url';
import caveatLatin from '@fontsource-variable/caveat/files/caveat-latin-wght-normal.woff2?url';
import caveatLatinExt from '@fontsource-variable/caveat/files/caveat-latin-ext-wght-normal.woff2?url';
import plexArabic400 from '@fontsource/ibm-plex-sans-arabic/files/ibm-plex-sans-arabic-arabic-400-normal.woff2?url';
import plexArabic500 from '@fontsource/ibm-plex-sans-arabic/files/ibm-plex-sans-arabic-arabic-500-normal.woff2?url';
import plexArabic600 from '@fontsource/ibm-plex-sans-arabic/files/ibm-plex-sans-arabic-arabic-600-normal.woff2?url';
import plexArabic700 from '@fontsource/ibm-plex-sans-arabic/files/ibm-plex-sans-arabic-arabic-700-normal.woff2?url';
import naskhArabic from '@fontsource-variable/noto-naskh-arabic/files/noto-naskh-arabic-arabic-wght-normal.woff2?url';
import cairoArabic from '@fontsource-variable/cairo/files/cairo-arabic-wght-normal.woff2?url';
import ruqaaArabic400 from '@fontsource/aref-ruqaa/files/aref-ruqaa-arabic-400-normal.woff2?url';
import ruqaaArabic700 from '@fontsource/aref-ruqaa/files/aref-ruqaa-arabic-700-normal.woff2?url';
import { configureSlideFonts } from '@noetix/slides';

/**
 * The bundled font files of the slide themes (see packages/slides/src/fonts.ts). Imported once
 * before any slide is drawn; each file is fetched only when a deck needs it.
 */
configureSlideFonts({
  'inter-latin': interLatin,
  'inter-latin-ext': interLatinExt,
  'jakarta-latin': jakartaLatin,
  'jakarta-latin-ext': jakartaLatinExt,
  'mono-latin': monoLatin,
  'mono-latin-ext': monoLatinExt,
  'newsreader-latin': newsreaderLatin,
  'newsreader-latin-ext': newsreaderLatinExt,
  'newsreader-latin-italic': newsreaderLatinItalic,
  'newsreader-latin-ext-italic': newsreaderLatinExtItalic,
  'caveat-latin': caveatLatin,
  'caveat-latin-ext': caveatLatinExt,
  'plex-arabic-400': plexArabic400,
  'plex-arabic-500': plexArabic500,
  'plex-arabic-600': plexArabic600,
  'plex-arabic-700': plexArabic700,
  'naskh-arabic': naskhArabic,
  'cairo-arabic': cairoArabic,
  'ruqaa-arabic-400': ruqaaArabic400,
  'ruqaa-arabic-700': ruqaaArabic700,
});
