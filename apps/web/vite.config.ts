import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

function pdfjsAssetsPlugin(): Plugin {
  const pkgDir = dirname(fileURLToPath(import.meta.resolve('pdfjs-dist/package.json')));
  const folders = ['cmaps', 'standard_fonts'] as const;
  let outDir = 'dist';
  let ssr = false;

  return {
    name: 'noetix-pdfjs-assets',
    configResolved(config) {
      outDir = config.build.outDir;
      ssr = Boolean(config.build.ssr);
    },
    configureServer(server) {
      server.middlewares.use('/pdfjs', (req, res, next) => {
        const clean = (req.url || '').split('?')[0]!.replace(/^\/+/, '');
        const safe = normalize(clean).replace(/^(\.\.[/\\])+/, '');
        const folder = safe.split(/[/\\]/)[0];
        if (!folder || !(folders as readonly string[]).includes(folder)) return next();
        const filePath = join(pkgDir, safe);
        if (!existsSync(filePath)) return next();
        res.setHeader('Content-Type', filePath.endsWith('.bcmap') ? 'application/octet-stream' : 'application/octet-stream');
        res.end(readFileSync(filePath));
      });
    },
    closeBundle() {
      // Vitest runs Vite with a placeholder outDir; there is no bundle to add assets to.
      // The prerender bundle is thrown away after the build.
      if (process.env.VITEST || ssr) return;
      for (const folder of folders) {
        const srcDir = join(pkgDir, folder);
        const destDir = join(outDir, 'pdfjs', folder);
        mkdirSync(destDir, { recursive: true });
        for (const file of readdirSync(srcDir)) {
          copyFileSync(join(srcDir, file), join(destDir, file));
        }
      }
    },
  };
}

// The shared slide renderer (packages/slides), plain TypeScript bundled into the site.
const slidesPackage = fileURLToPath(new URL('../../packages/slides/src', import.meta.url));

export default defineConfig({
  plugins: [react(), pdfjsAssetsPlugin()],
  resolve: { alias: { '@noetix/slides': slidesPackage } },
  // The dev server may read packages/slides, outside this folder.
  server: { allowedHosts: ['.trycloudflare.com'], fs: { allow: [fileURLToPath(new URL('../../', import.meta.url))] } },
});
