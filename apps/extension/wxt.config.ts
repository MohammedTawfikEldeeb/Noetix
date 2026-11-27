// @ts-expect-error This file runs in Node; the extension itself has no Node types.
import { readdirSync } from 'node:fs';
// @ts-expect-error Same.
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'wxt';

const buildEnv = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
const externalWebOrigins: string[] = (buildEnv?.NOETIX_WEB_ORIGINS || 'http://localhost:5173,http://127.0.0.1:5173,https://noetix.app')
  .split(',')
  .map((origin) => origin.trim().replace(/\/$/, ''))
  .filter(Boolean);

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  hooks: {
    // The data files pdf.js loads at run time in the Noetix PDF reader.
    'build:publicAssets': (_wxt, assets) => {
      const root = fileURLToPath(new URL('./node_modules/pdfjs-dist/', import.meta.url));
      for (const folder of ['cmaps', 'standard_fonts', 'wasm']) {
        for (const file of readdirSync(root + folder)) {
          assets.push({ absoluteSrc: `${root}${folder}/${file}`, relativeDest: `pdfjs/${folder}/${file}` });
        }
      }
    },
  },
  manifest: {
    name: 'Noetix',
    description: 'Understand more. Remember better.',
    version: '0.1.0',
    permissions: ['sidePanel', 'activeTab', 'storage', 'clipboardWrite', 'identity', 'scripting', 'contextMenus'],
    externally_connectable: { matches: externalWebOrigins.map((origin) => `${origin}/*`) },
    host_permissions: ['http://127.0.0.1:8000/*'],
    // file:///* lets Noetix read a PDF opened from this computer (Chrome also asks the user to
    // turn on "Allow access to file URLs" for the extension).
    optional_host_permissions: ['http://*/*', 'https://*/*', 'file:///*'],
    // Requested on the first Markdown/TXT export, to save into Downloads/Noetix/… folders.
    optional_permissions: ['downloads'],
    action: { default_title: 'Open Noetix' },
    side_panel: { default_path: 'sidepanel.html' },
  },
});
