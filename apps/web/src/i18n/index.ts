/**
 * The public pages in more than one language. English lives at the root and every other
 * language under its own prefix (/ar/pricing), so each has its own address for search.
 * The language comes from the address and a switch loads the new page, so it is fixed for
 * the life of a page: `t` can be a plain function.
 *
 * The English sentence is the key. Each language has a file in ./dictionaries, loaded only by
 * the pages in that language. A missing entry shows the English one, and i18n.test.ts fails.
 */
export type Locale = 'en' | 'ar' | 'es' | 'fr' | 'de' | 'pt' | 'hi' | 'ja' | 'ko' | 'zh';

/** `code` is the address prefix; `lang` is what the page and search engines are told. */
export const LOCALES: { code: Locale; lang: string; name: string; dir: 'ltr' | 'rtl' }[] = [
  { code: 'en', lang: 'en', name: 'English', dir: 'ltr' },
  { code: 'ar', lang: 'ar', name: 'العربية', dir: 'rtl' },
  { code: 'es', lang: 'es', name: 'Español', dir: 'ltr' },
  { code: 'fr', lang: 'fr', name: 'Français', dir: 'ltr' },
  { code: 'de', lang: 'de', name: 'Deutsch', dir: 'ltr' },
  { code: 'pt', lang: 'pt-BR', name: 'Português', dir: 'ltr' },
  { code: 'hi', lang: 'hi', name: 'हिन्दी', dir: 'ltr' },
  { code: 'ja', lang: 'ja', name: '日本語', dir: 'ltr' },
  { code: 'ko', lang: 'ko', name: '한국어', dir: 'ltr' },
  { code: 'zh', lang: 'zh-CN', name: '中文', dir: 'ltr' },
];

export const localeInfo = (code: Locale) => LOCALES.find((entry) => entry.code === code)!;

/** The dictionaries loaded so far. The build and the tests fill all of them (see ./all). */
export const DICTIONARIES: Partial<Record<Locale, Record<string, string>>> = {};

const files = import.meta.glob<Record<string, string>>('./dictionaries/*.ts', { import: 'default' });

export async function loadDictionary(locale: Locale): Promise<void> {
  const load = files[`./dictionaries/${locale}.ts`];
  if (load && !DICTIONARIES[locale]) DICTIONARIES[locale] = await load();
}

/** Paths that exist in every language. Everything else is English only for now. */
export const TRANSLATED_PATHS = ['/', '/pricing', '/youtube-summarizer', '/pdf-summarizer', '/web-page-summarizer', '/notion-obsidian-export'];

let current: Locale = 'en';

export const getLocale = (): Locale => current;

export function setLocale(locale: Locale): void {
  current = locale;
}

/** "/ar/pricing" is the Arabic "/pricing". */
export function splitLocale(path: string): { locale: Locale; path: string } {
  const normalized = path.replace(/\/+$/, '') || '/';
  for (const { code } of LOCALES) {
    if (code === 'en') continue;
    if (normalized === `/${code}` || normalized.startsWith(`/${code}/`)) {
      const rest = normalized.slice(code.length + 1) || '/';
      // Only translated pages have a prefixed address; "/ar/library" is not one.
      if (TRANSLATED_PATHS.includes(rest)) return { locale: code, path: rest };
    }
  }
  return { locale: 'en', path: normalized };
}

/** The address of `path` in a language. Pages that are not translated keep their one address. */
export function localePath(path: string, locale: Locale = current): string {
  if (locale === 'en') return path;
  const [base = '', hash] = path.split('#');
  const page = base.split('?')[0] || '/';
  if (!TRANSLATED_PATHS.includes(page)) return path;
  const prefixed = page === '/' ? `/${locale}` : `/${locale}${page}`;
  return `${prefixed}${base.slice(page.length)}${hash === undefined ? '' : `#${hash}`}`;
}

/** Sentences asked for that the current language lacks; the test reads it after rendering. */
export const missing = new Set<string>();

/** The sentence in the page's language; `{name}` is replaced from `values`. */
export function t(english: string, values?: Record<string, string | number>): string {
  const found = current === 'en' ? english : DICTIONARIES[current]?.[english];
  if (found === undefined) missing.add(english);
  const text = found ?? english;
  return values ? text.replace(/\{(\w+)\}/g, (match, name: string) => String(values[name] ?? match)) : text;
}

/** A number with the grouping the page's language uses. Arabic keeps the Latin digits and commas. */
export function formatNumber(value: number): string {
  return value.toLocaleString(current === 'en' || current === 'ar' ? 'en-US' : localeInfo(current).lang);
}
