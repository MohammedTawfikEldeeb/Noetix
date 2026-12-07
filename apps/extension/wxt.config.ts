// @ts-expect-error This file runs in Node; the extension itself has no Node types.
import { readdirSync } from 'node:fs';
// @ts-expect-error Same.
import { fileURLToPath } from 'node:url';
import { loadEnv } from 'vite';
import { defineConfig } from 'wxt';

const extensionRoot = fileURLToPath(new URL('./', import.meta.url));

/**
 * The same VITE_* values the extension code is built with: `.env`, then `.env.<mode>`
 * (`wxt build`/`wxt zip` use mode "production", so `.env.production` holds the release URLs).
 */
const buildEnv = (mode: string) => loadEnv(mode, extensionRoot, 'VITE_');

const originOf = (url: string | undefined): string | null => {
  try {
    return url ? new URL(url).origin : null;
  } catch {
    return null;
  }
};

const isLocal = (origin: string) => /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin);

/**
 * Pages allowed to message the extension (the website hands sign-in sessions over this way).
 * Local dev servers are dropped from production builds: any local page could otherwise talk to it.
 */
function webOrigins(env: Record<string, string>, mode: string): string[] {
  const listed = (env.VITE_NOETIX_WEB_ORIGINS || env.VITE_NOETIX_WEB_URL || 'https://noetixhub.com')
    .split(',')
    .map((origin) => originOf(origin.trim()))
    .filter((origin): origin is string => Boolean(origin));
  const kept = mode === 'production' ? listed.filter((origin) => !isLocal(origin)) : listed;
  return [...new Set(kept)];
}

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
    // A store package must talk to the real services; a local-API zip would ship broken.
    'zip:start': (wxt) => {
      const env = buildEnv(wxt.config.mode);
      const problems = [
        ['VITE_NOETIX_API_BASE', env.VITE_NOETIX_API_BASE],
        ['VITE_NOETIX_WEB_URL', env.VITE_NOETIX_WEB_URL],
        ['VITE_SUPABASE_URL', env.VITE_SUPABASE_URL],
      ].filter(([, value]) => !value || !value.startsWith('https://') || isLocal(originOf(value) ?? ''))
        .map(([name, value]) => `${name}=${value || '(unset)'}`);
      if (problems.length) {
        throw new Error(`Refusing to zip a release that points at non-production URLs: ${problems.join(', ')}. Set them in apps/extension/.env.production.`);
      }
    },
  },
  manifest: ({ mode }) => {
    const env = buildEnv(mode);
    return {
      // Store name and summary per language live in public/_locales. Each folder there also adds
      // that language to the store dashboard, for the texts in docs/store-listing.
      default_locale: 'en',
      name: '__MSG_extName__',
      short_name: 'Noetix',
      description: '__MSG_extDescription__',
      version: '0.1.10',
      homepage_url: 'https://noetixhub.com',
      permissions: ['sidePanel', 'activeTab', 'storage', 'scripting', 'contextMenus'],
      externally_connectable: { matches: webOrigins(env, mode).map((origin) => `${origin}/*`) },
      // YouTube is already covered by the content script's install warning. Naming it here also
      // lets Noetix add that script to tabs opened before an install or update.
      host_permissions: ['https://www.youtube.com/*'],
      // api.noetixhub.com and Supabase both allow CORS from chrome-extension:// origins,
      // so neither needs host_permissions (which would show extra domains in the install prompt).
      // Never ask for access to them before calling them either.
      // file:///* lets Noetix read a PDF opened from this computer (Chrome also asks the user to
      // turn on "Allow access to file URLs" for the extension).
      optional_host_permissions: ['http://*/*', 'https://*/*', 'file:///*'],
      // Requested on the first Markdown/TXT export, to save into Downloads/Noetix/… folders.
      optional_permissions: ['downloads'],
      action: { default_title: 'Open Noetix' },
      side_panel: { default_path: 'sidepanel.html' },
    };
  },
});
