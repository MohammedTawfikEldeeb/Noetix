/**
 * Search metadata for every page. The app applies it on navigation, and the build writes it into
 * each prerendered page and into sitemap.xml, so a public page is added here and nowhere else.
 */
import { DICTIONARIES, LOCALES, TRANSLATED_PATHS, localePath, splitLocale, type Locale } from './i18n';

export const SITE_URL = 'https://noetixhub.com';

export interface PublicPage {
  path: string;
  title: string;
  description: string;
}

export interface PageMeta {
  title: string;
  description: string;
  /** Absolute address for search engines. Null on pages that must stay out of search. */
  canonical: string | null;
  /** The same page in each language, for hreflang. Empty on pages in English only. */
  alternates: { hreflang: string; href: string }[];
}

export const PUBLIC_PAGES: PublicPage[] = [
  {
    path: '/',
    title: 'Noetix — AI Summarizer & Notes for YouTube, PDFs & Web Pages',
    description: 'Noetix is an AI Chrome extension that summarizes YouTube videos, PDFs, and web pages, lets you highlight, take notes, ask questions, and export to Notion or Obsidian.',
  },
  {
    path: '/pricing',
    title: 'Pricing: Free, Starter, Pro & Ultimate Plans — Noetix',
    description: 'Compare the Noetix Free, Starter, Pro and Ultimate plans for AI summaries of YouTube videos, PDFs and web pages, with chat, notes, and Notion or Obsidian export.',
  },
  {
    path: '/youtube-summarizer',
    title: 'YouTube Video Summarizer for Chrome with Transcript — Noetix',
    description: 'Summarize YouTube videos with AI, highlight the transcript, ask questions with timestamped answers, and save notes at the exact second. Free plan available.',
  },
  {
    path: '/pdf-summarizer',
    title: 'AI PDF Summarizer: Chat with a PDF, with Page Numbers — Noetix',
    description: 'Summarize a PDF with AI and chat with it. Answers cite page numbers you can click. Highlight in seven colors and export your notes. Free plan available.',
  },
  {
    path: '/web-page-summarizer',
    title: 'Web Page Summarizer and Highlighter for Chrome — Noetix',
    description: 'Summarize articles and web pages in Chrome’s side panel. Highlight text, take notes, ask questions about the page, and find it all again in your library.',
  },
  {
    path: '/notion-obsidian-export',
    title: 'Export YouTube, Web and PDF Notes to Notion or Obsidian — Noetix',
    description: 'Send AI summaries, YouTube transcripts, highlights and notes to Notion, Obsidian, Markdown or plain text, organized by source and without duplicates.',
  },
  {
    path: '/contact',
    title: 'Contact — Noetix',
    description: 'Get in touch with the Noetix team for support, feedback, or questions.',
  },
  {
    path: '/privacy',
    title: 'Privacy Policy — Noetix',
    description: 'Learn how Noetix handles your data, privacy, and saved summaries.',
  },
  {
    path: '/terms',
    title: 'Terms of Service — Noetix',
    description: 'Read the Terms of Service for using the Noetix Chrome extension and web app.',
  },
  {
    path: '/refund',
    title: 'Refund Policy — Noetix',
    description: 'Read the Noetix subscription and refund policy.',
  },
];

/** "/pricing/" and "/pricing" are the same page. */
export function normalizePath(path: string): string {
  return path.replace(/\/+$/, '') || '/';
}

/** Pages behind sign-in. They are served from app-shell.html; see public/_redirects. */
export function isPrivatePath(path: string): boolean {
  const normalized = normalizePath(path);
  return ['/login', '/library', '/account'].some((base) => normalized === base || normalized.startsWith(`${base}/`));
}

const absolute = (path: string, locale: Locale) => `${SITE_URL}${localePath(path, locale)}`;

function alternatesOf(path: string): PageMeta['alternates'] {
  if (!TRANSLATED_PATHS.includes(path)) return [];
  return [...LOCALES.map(({ code, lang }) => ({ hreflang: lang, href: absolute(path, code) })), { hreflang: 'x-default', href: absolute(path, 'en') }];
}

/** Every prerendered address: each public page, then the translated ones. */
export const PAGE_ADDRESSES: string[] = [
  ...PUBLIC_PAGES.map((page) => page.path),
  ...LOCALES.filter(({ code }) => code !== 'en').flatMap(({ code }) => TRANSLATED_PATHS.map((path) => localePath(path, code))),
];

export function pageMeta(address: string): PageMeta {
  const { locale, path: normalized } = splitLocale(normalizePath(address));
  const page = PUBLIC_PAGES.find((entry) => entry.path === normalized);
  if (page) {
    const say = (text: string) => (locale === 'en' ? text : DICTIONARIES[locale]?.[text] ?? text);
    return { title: say(page.title), description: say(page.description), canonical: absolute(page.path, locale), alternates: alternatesOf(page.path) };
  }
  const description = PUBLIC_PAGES[0]!.description;
  return { title: isPrivatePath(normalized) ? 'Noetix' : 'Page not found — Noetix', description, canonical: null, alternates: [] };
}

/** The tags that differ between pages, as [attribute, name, content]. */
function metaTags(meta: PageMeta): [attribute: 'name' | 'property', name: string, content: string][] {
  return [
    ['name', 'description', meta.description],
    ['name', 'robots', meta.canonical ? 'index, follow' : 'noindex, nofollow'],
    ['property', 'og:title', meta.title],
    ['property', 'og:description', meta.description],
    ['property', 'og:url', meta.canonical ?? `${SITE_URL}/`],
    ['name', 'twitter:title', meta.title],
    ['name', 'twitter:description', meta.description],
  ];
}

const escapeHtml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The same tags as HTML, for the build. */
export function renderHead(meta: PageMeta): string {
  return [
    `<title>${escapeHtml(meta.title)}</title>`,
    ...metaTags(meta).map(([attribute, name, content]) => `<meta ${attribute}="${name}" content="${escapeHtml(content)}" />`),
    ...(meta.canonical ? [`<link rel="canonical" href="${meta.canonical}" />`] : []),
    ...meta.alternates.map((alternate) => `<link rel="alternate" hreflang="${alternate.hreflang}" href="${alternate.href}" />`),
  ].join('\n    ');
}

/** Updates the open document after an in-app navigation. Creates the tags the dev server does not have. */
export function applyPageMeta(path: string): void {
  const meta = pageMeta(path);
  document.title = meta.title;
  for (const [attribute, name, content] of metaTags(meta)) {
    let tag = document.querySelector(`meta[${attribute}="${name}"]`);
    if (!tag) {
      tag = document.createElement('meta');
      tag.setAttribute(attribute, name);
      document.head.append(tag);
    }
    tag.setAttribute('content', content);
  }
  document.querySelectorAll('link[rel="alternate"][hreflang]').forEach((tag) => tag.remove());
  for (const alternate of meta.alternates) {
    const tag = document.createElement('link');
    tag.rel = 'alternate';
    tag.hreflang = alternate.hreflang;
    tag.href = alternate.href;
    document.head.append(tag);
  }
  let link = document.querySelector('link[rel="canonical"]');
  if (!meta.canonical) { link?.remove(); return; }
  if (!link) {
    link = document.createElement('link');
    link.setAttribute('rel', 'canonical');
    document.head.append(link);
  }
  link.setAttribute('href', meta.canonical);
}

export function renderSitemap(): string {
  const urls = PAGE_ADDRESSES.map((address) => `  <url><loc>${SITE_URL}${address}</loc></url>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}
