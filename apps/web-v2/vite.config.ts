import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { NOT_FOUND_PAGE, PRIVATE_PAGE, SEO_PAGES, SITE, jsonLd, type SeoPage } from './src/seo/pages';

/** pdf.js loads its character maps and standard fonts at run time: serve them in dev, copy them on build. */
function pdfjsAssetsPlugin(): Plugin {
  const pkgDir = dirname(fileURLToPath(import.meta.resolve('pdfjs-dist/package.json')));
  const folders = ['cmaps', 'standard_fonts'] as const;
  let outDir = 'dist';
  return {
    name: 'noetix-pdfjs-assets',
    configResolved(config) {
      outDir = config.build.outDir;
    },
    configureServer(server) {
      server.middlewares.use('/pdfjs', (req, res, next) => {
        const clean = (req.url || '').split('?')[0]!.replace(/^\/+/, '');
        const safe = normalize(clean).replace(/^(\.\.[/\\])+/, '');
        const folder = safe.split(/[/\\]/)[0];
        if (!folder || !(folders as readonly string[]).includes(folder)) return next();
        const filePath = join(pkgDir, safe);
        if (!existsSync(filePath)) return next();
        res.setHeader('Content-Type', 'application/octet-stream');
        res.end(readFileSync(filePath));
      });
    },
    closeBundle() {
      for (const folder of folders) {
        const srcDir = join(pkgDir, folder);
        const destDir = join(outDir, 'pdfjs', folder);
        mkdirSync(destDir, { recursive: true });
        for (const file of readdirSync(srcDir)) copyFileSync(join(srcDir, file), join(destDir, file));
      }
    },
  };
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The <head> tags and readable content for one page, in place of the home page's. */
function pageHtml(template: string, page: SeoPage): string {
  const url = `${SITE}${page.path === '/' ? '/' : page.path}`;
  const head = [
    `<title>${esc(page.title)}</title>`,
    `<meta name="description" content="${esc(page.description)}" />`,
    `<link rel="canonical" href="${url}" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="Noetix" />`,
    `<meta property="og:title" content="${esc(page.title)}" />`,
    `<meta property="og:description" content="${esc(page.description)}" />`,
    `<meta property="og:url" content="${url}" />`,
    `<meta property="og:image" content="${SITE}/og-image.png" />`,
    `<meta property="og:image:width" content="1200" />`,
    `<meta property="og:image:height" content="630" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${esc(page.title)}" />`,
    `<meta name="twitter:description" content="${esc(page.description)}" />`,
    page.inSitemap ? '' : `<meta name="robots" content="noindex" />`,
    `<script type="application/ld+json">${JSON.stringify(jsonLd(page).length === 1 ? jsonLd(page)[0] : jsonLd(page)).replace(/</g, '\\u003c')}</script>`,
  ].filter(Boolean).join('\n    ');
  const links = SEO_PAGES.filter((p) => p.h1 && p.path !== page.path)
    .map((p) => `<a href="${p.path}">${esc(p.h1!)}</a>`).join(' · ');
  const body = page.h1
    ? `<main class="seo-page"><h1>${esc(page.h1)}</h1>${page.intro ? `<p>${esc(page.intro)}</p>` : ''}${(page.sections ?? [])
        .map((s) => `<h2>${esc(s.heading)}</h2><ul>${s.points.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`)
        .join('')}<p><a href="/login?next=%2Fyoutube">Start free with 100 credits</a></p><nav>${links}</nav></main>`
    : '';
  // Everything between the SEO markers in index.html is the home page's; swap it.
  const out = template.replace(/<!-- seo:start -->[\s\S]*?<!-- seo:end -->/, head).replace('<div id="root"></div>', `<div id="root">${body}</div>`);
  if (out === template) throw new Error('index.html has no <!-- seo:start --> … <!-- seo:end --> block');
  return out;
}

/** A page that is no address of its own (the 404 page, the private shell): a title, and out of search. */
function bareHtml(template: string, page: { title: string }): string {
  const head = `<title>${esc(page.title)}</title>\n    <meta name="robots" content="noindex" />`;
  return template.replace(/<!-- seo:start -->[\s\S]*?<!-- seo:end -->/, head);
}

/** One HTML file per public page, so every URL has its own title, canonical and content; and the sitemap. */
function seoPagesPlugin(): Plugin {
  let outDir = 'dist';
  return {
    name: 'noetix-seo-pages',
    apply: 'build',
    configResolved(config) {
      outDir = config.build.outDir;
    },
    closeBundle() {
      const indexPath = join(outDir, 'index.html');
      const template = readFileSync(indexPath, 'utf8');
      for (const page of SEO_PAGES) {
        const html = pageHtml(template, page);
        // Cloudflare serves /pricing from pricing.html (html_handling: drop-trailing-slash).
        writeFileSync(page.path === '/' ? indexPath : join(outDir, `${page.path.slice(1)}.html`), html);
      }
      writeFileSync(join(outDir, '404.html'), bareHtml(template, NOT_FOUND_PAGE));
      writeFileSync(join(outDir, 'app-shell.html'), bareHtml(template, PRIVATE_PAGE));
      const today = new Date().toISOString().slice(0, 10);
      const urls = SEO_PAGES.filter((p) => p.inSitemap)
        .map((p) => `  <url><loc>${SITE}${p.path}</loc><lastmod>${today}</lastmod>${p.priority ? `<priority>${p.priority.toFixed(1)}</priority>` : ''}</url>`)
        .join('\n');
      writeFileSync(join(outDir, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`);
    },
  };
}

// The shared slide renderer, also used by the extension and the first website.
const slidesPackage = fileURLToPath(new URL('../../packages/slides/src', import.meta.url));

export default defineConfig({
  plugins: [react(), pdfjsAssetsPlugin(), seoPagesPlugin()],
  resolve: { alias: { '@noetix/slides': slidesPackage } },
  server: { fs: { allow: [fileURLToPath(new URL('../../', import.meta.url))] } },
});
