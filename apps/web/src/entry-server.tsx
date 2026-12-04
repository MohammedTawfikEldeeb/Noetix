/** Build-time only: turns each public page into HTML. Used by scripts/prerender.mjs. */
import { renderToString } from 'react-dom/server';
import './i18n/all';
import { localeInfo, setLocale, splitLocale } from './i18n';
import { PAGE_ADDRESSES, SITE_URL, pageMeta, renderHead, renderSitemap } from './seo';
import { SOCIAL_LINKS, storeUrl } from './shared';
import { App } from './site';

export { PAGE_ADDRESSES, renderSitemap };

function structuredData(): string {
  const graph = [
    { '@type': 'WebSite', name: 'Noetix', alternateName: 'NoetixHub', url: `${SITE_URL}/` },
    {
      '@type': 'Organization',
      name: 'Noetix',
      url: `${SITE_URL}/`,
      logo: `${SITE_URL}/icon-192.png`,
      sameAs: [...SOCIAL_LINKS.map((link) => link.href), ...(storeUrl ? [storeUrl] : [])],
    },
    {
      '@type': 'SoftwareApplication',
      name: 'Noetix',
      applicationCategory: 'BrowserApplication',
      operatingSystem: 'Chrome',
      url: `${SITE_URL}/`,
      ...(storeUrl ? { installUrl: storeUrl } : {}),
      image: `${SITE_URL}/og-image.png`,
      description: pageMeta('/').description,
      offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
    },
  ];
  // "<" is escaped so no value can close the script tag.
  const json = JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }).replace(/</g, '\\u003c');
  return `<script type="application/ld+json">${json}</script>`;
}

export function renderPage(address: string): { head: string; body: string; lang: string; dir: string } {
  const { locale, path } = splitLocale(address);
  setLocale(locale);
  const head = renderHead(pageMeta(address));
  const { lang, dir } = localeInfo(locale);
  return {
    head: address === '/' ? `${head}\n    ${structuredData()}` : head,
    body: renderToString(<App initialPath={path} />),
    lang,
    dir,
  };
}

/** Head of the empty page that private routes start from. */
export function renderShellHead(): string {
  return renderHead(pageMeta('/login'));
}
