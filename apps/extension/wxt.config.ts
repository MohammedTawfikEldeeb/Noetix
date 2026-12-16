// This file runs in Node. The extension declares no Node types, though the `docx` package's
// typings bring them in, so these imports may or may not type-check: ignore either way.
// @ts-ignore
import { readdirSync } from 'node:fs';
// @ts-ignore
import { fileURLToPath } from 'node:url';
import { loadEnv } from 'vite';
import { defineConfig } from 'wxt';

const extensionRoot = fileURLToPath(new URL('./', import.meta.url));
// The shared slide renderer (packages/slides), plain TypeScript bundled into the extension.
const slidesPackage = fileURLToPath(new URL('../../packages/slides/src', import.meta.url));
const repoRoot = fileURLToPath(new URL('../../', import.meta.url));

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

/**
 * `npm run build:store-id`: a local test build that loads unpacked with the Chrome Web Store ID,
 * so noetixhub.com (which only talks to the store IDs) can sign it in. It carries the store's
 * public key, read from NOETIX_STORE_PUBLIC_KEY in .env.production, and goes to its own folder:
 * normal builds and store zips never get a `key`.
 */
// @ts-ignore: Node global in a Node-only file.
const storeIdBuild = globalThis.process?.env?.NOETIX_STORE_ID_BUILD === '1';

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  ...(storeIdBuild ? { outDirTemplate: 'chrome-mv3-store-id' } : {}),
  alias: { '@noetix/slides': slidesPackage },
  // The dev server may read packages/slides, outside this folder.
  vite: () => ({ server: { fs: { allow: [repoRoot] } } }),
  // Firefox (addons.mozilla.org) needs the source code of the bundled build. `.env.production` holds
  // only public values (URLs, the Supabase publishable key, the Sentry DSN), all of them in the bundle too,
  // and a reviewer needs it to rebuild the same files. See SOURCE_CODE_REVIEW.md.
  // The sources archive starts at the repository root so it also carries packages/slides,
  // which the extension bundles. Only these two folders go in; see SOURCE_CODE_REVIEW.md.
  zip: {
    sourcesRoot: repoRoot,
    includeSources: ['apps/extension/**/*', 'apps/extension/.env.production', 'packages/slides/**/*'],
  },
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
    // The Firefox website bridge runs on the website origins of this build mode (localhost in development).
    'build:manifestGenerated': (wxt, manifest) => {
      if (wxt.config.browser !== 'firefox') return;
      const matches = webOrigins(buildEnv(wxt.config.mode), wxt.config.mode).map((origin) => `${origin}/*`);
      for (const script of manifest.content_scripts ?? []) {
        if (script.js?.some((file) => file.includes('website-bridge'))) script.matches = matches;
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
  manifest: ({ mode, browser }) => {
    const env = buildEnv(mode);
    const firefox = browser === 'firefox';
    return {
      // Store name and summary per language live in public/_locales. Each folder there also adds
      // that language to the store dashboard, for the texts in docs/store-listing.
      default_locale: 'en',
      // AMO caps names at 50 characters, so Firefox gets its own shorter one.
      name: firefox ? '__MSG_extNameFirefox__' : '__MSG_extName__',
      short_name: 'Noetix',
      description: '__MSG_extDescription__',
      version: '0.1.14',
      ...(storeIdBuild ? { key: loadEnv(mode, extensionRoot, 'NOETIX_STORE_').NOETIX_STORE_PUBLIC_KEY } : {}),
      homepage_url: 'https://noetixhub.com',
      // Firefox opens the panel as its sidebar (sidebar_action, added by WXT): no sidePanel API.
      permissions: [...(firefox ? [] : ['sidePanel']), 'activeTab', 'storage', 'scripting', 'contextMenus'],
      // Firefox has no externally_connectable: the website-bridge content script carries those messages.
      ...(firefox ? {} : { externally_connectable: { matches: webOrigins(env, mode).map((origin) => `${origin}/*`) } }),
      // YouTube is already covered by the content script's install warning. Naming it here also
      // lets Noetix add that script to tabs opened before an install or update.
      host_permissions: ['https://www.youtube.com/*'],
      // api.noetixhub.com and Supabase both allow CORS from chrome-extension:// and moz-extension://
      // origins, so neither needs host_permissions (which would show extra domains in the install prompt).
      // Never ask for access to them before calling them either.
      // file:///* lets Noetix read a PDF opened from this computer (Chrome also asks the user to
      // turn on "Allow access to file URLs" for the extension). Firefox gives extensions no file access.
      optional_host_permissions: ['http://*/*', 'https://*/*', ...(firefox ? [] : ['file:///*'])],
      // Requested on the first Markdown/TXT export, to save into Downloads/Noetix/… folders.
      optional_permissions: ['downloads'],
      action: { default_title: 'Open Noetix' },
      ...(firefox
        ? {
            browser_specific_settings: {
              gecko: {
                // Permanent once on addons.mozilla.org: never change it.
                id: 'noetix@noetixhub.com',
                // 140 (the current ESR) is the first with data_collection_permissions.
                strict_min_version: '140.0',
                // What the install prompt lists. Noetix needs an account and sends the pages the user
                // chooses to process to its servers. Error reports to Sentry are the user's choice
                // (shared/observability/sentry.ts checks it); Firefox only allows that one as optional.
                data_collection_permissions: {
                  required: ['personallyIdentifyingInfo', 'authenticationInfo', 'websiteContent', 'browsingActivity'],
                  optional: ['technicalAndInteraction'],
                },
              },
            },
          }
        : { side_panel: { default_path: 'sidepanel.html' } }),
    };
  },
});
