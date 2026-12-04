// Runs after both Vite builds. Writes dist/<page>.html for every public page, 404.html,
// app-shell.html (the empty start of private pages, see public/_redirects) and sitemap.xml.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { PAGE_ADDRESSES, renderPage, renderShellHead, renderSitemap } from '../dist-ssr/entry-server.js';

const dist = new URL('../dist/', import.meta.url);
const HEAD = '<!--seo-head-->';
const ROOT = '<div id="root"></div>';
const template = readFileSync(new URL('index.html', dist), 'utf8');
for (const marker of [HEAD, ROOT]) {
  if (template.split(marker).length !== 2) throw new Error(`index.html must contain ${marker} exactly once.`);
}

// Replacer functions, because "$" in the content has a meaning in replacement strings.
const fill = (head, body) =>
  template.replace(HEAD, () => head).replace(ROOT, () => `<div id="root">${body}</div>`);

const check = (file, html, expected) => {
  const headings = html.match(/<h1[\s>]/g)?.length ?? 0;
  if (headings !== 1) throw new Error(`${file} has ${headings} <h1> elements instead of 1.`);
  for (const text of expected) if (!html.includes(text)) throw new Error(`${file} is missing ${text}`);
};

for (const path of PAGE_ADDRESSES) {
  const file = path === '/' ? 'index.html' : `${path.slice(1)}.html`;
  const { head, body, lang, dir } = renderPage(path);
  const html = fill(head, body).replace('<html lang="en"', `<html lang="${lang}" dir="${dir}"`);
  check(file, html, [`<html lang="${lang}" dir="${dir}"`, `<link rel="canonical" href="https://noetixhub.com${path}" />`, 'content="index, follow"']);
  mkdirSync(new URL('./', new URL(file, dist)), { recursive: true });
  writeFileSync(new URL(file, dist), html);
}

const missing = renderPage('/404');
const missingHtml = fill(missing.head, missing.body);
check('404.html', missingHtml, ['content="noindex, nofollow"', 'Page not found']);
writeFileSync(new URL('404.html', dist), missingHtml);
writeFileSync(new URL('app-shell.html', dist), fill(renderShellHead(), ''));
writeFileSync(new URL('sitemap.xml', dist), renderSitemap());
rmSync(new URL('../dist-ssr/', import.meta.url), { recursive: true, force: true });

console.log(`Prerendered ${PAGE_ADDRESSES.length} pages, 404.html, app-shell.html and sitemap.xml.`);
// The Supabase client keeps a timer running, which would hold the build open.
process.exit(0);
