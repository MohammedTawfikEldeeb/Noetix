import { getKv, setKv, subscribeKv } from '../storage/sync-kv';

/**
 * The app in ten languages. The English sentence is the key; each language has a file in
 * ./dictionaries, loaded once before the app renders. A missing entry shows the English one.
 * The language is fixed for the life of a view: switching saves the choice and reloads,
 * so `t` can be a plain synchronous function.
 */
export type Locale = 'en' | 'ar' | 'es' | 'fr' | 'de' | 'pt' | 'hi' | 'ja' | 'ko' | 'zh';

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

const KEY = 'noetix.v2.locale';
let current: Locale = 'en';
let words: Record<string, string> = {};
let reloadSubscribed = false;

export const getLocale = (): Locale => current;
export const localeInfo = (code: Locale = current) => LOCALES.find((l) => l.code === code)!;
export const isLocale = (v: unknown): v is Locale => LOCALES.some((l) => l.code === v);

/** The saved choice, else the browser's language when we have it, else English. */
function detect(): Locale {
  const saved = getKv(KEY);
  if (isLocale(saved)) return saved;
  if (typeof navigator !== 'undefined') {
    for (const tag of navigator.languages ?? [navigator.language]) {
      const code = tag?.toLowerCase().split('-')[0];
      if (isLocale(code)) return code;
    }
  }
  return 'en';
}

const files = import.meta.glob<Record<string, string>>('./dictionaries/*.ts', { import: 'default' });

/** Before the first render: pick the language, load its words, set the page's lang and direction. */
export async function initLocale(): Promise<void> {
  current = detect();
  const load = files[`./dictionaries/${current}.ts`];
  if (current !== 'en' && load) {
    words = await load().catch(() => ({}));
  } else {
    words = {};
  }
  const info = localeInfo(current);
  if (typeof document !== 'undefined') {
    document.documentElement.lang = info.lang;
    document.documentElement.dir = info.dir;
  }
  if (!reloadSubscribed) {
    reloadSubscribed = true;
    subscribeKv(KEY, (next) => {
      if (isLocale(next) && next !== current && typeof window !== 'undefined') {
        window.location.reload();
      }
    });
  }
}

export function setLocale(code: Locale): void {
  setKv(KEY, code);
  if (typeof window !== 'undefined') {
    window.location.reload();
  }
}

/** Syncs locale preference from user preferences or browser when no explicit local choice was set. */
export function syncLocaleFromPreferences(prefLocale: unknown): void {
  if (!isLocale(prefLocale)) return;
  if (getKv(KEY) === prefLocale) return;
  if (prefLocale !== current) {
    setKv(KEY, prefLocale);
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  }
}

/** The sentence in the app's language; `{name}` is filled from `values`. */
export function t(english: string, values?: Record<string, string | number>): string {
  const text = current === 'en' ? english : words[english] ?? english;
  return values ? text.replace(/\{(\w+)\}/g, (m, name: string) => String(values[name] ?? m)) : text;
}

/** A number with the grouping the language uses (Arabic keeps Latin digits). */
export function formatNumber(value: number): string {
  return value.toLocaleString(current === 'en' || current === 'ar' ? 'en-US' : localeInfo().lang);
}

/** A date in the app's language. */
export function formatDate(
  value: string | number | Date,
  options: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', year: 'numeric' },
): string {
  return new Date(value).toLocaleDateString(localeInfo().lang, options);
}
