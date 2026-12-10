# Noetix for Firefox: building from source

This archive holds the full source of the Noetix extension: `apps/extension/` (the extension itself)
and `packages/slides/` (our slide renderer, plain TypeScript that the extension bundles). The uploaded
package is built with [WXT](https://wxt.dev) (Vite + Rollup), which bundles and minifies the TypeScript/React code.

## Requirements

- Node.js 22 or newer (the uploaded package was built with Node 24), npm 10 or newer
- Any OS (built on Windows 11; Linux and macOS work the same)

## Build

```sh
cd apps/extension
npm ci
npm run zip:firefox
```

The package is written to `apps/extension/.output/noetixextension-<version>-firefox.zip`, and the unpacked
files to `apps/extension/.output/firefox-mv3/`. They match the uploaded package. `packages/slides` has no
dependencies of its own and needs no install.

`.env.production` (included) holds the build-time values: the public URLs of the Noetix API and
website, the Supabase project URL and its publishable (public) key, and the Sentry DSN. None of them
is a secret; all of them appear in the built bundle.

## Third-party code

Only npm packages listed in `package.json` / `package-lock.json`, unmodified. Notable ones:

- `pdfjs-dist` (Mozilla pdf.js): renders PDFs in the Noetix reader. Its worker, cmaps, standard fonts
  and wasm files are copied from `node_modules/pdfjs-dist` as they are (see the `build:publicAssets` hook in `wxt.config.ts`).
- `react`, `react-dom`, `react-markdown`, `remark-gfm`, `lucide-react`: the sidebar UI.
- `@fontsource/*`, `@fontsource-variable/*`: font files for slides and PDF export, bundled so no font is
  loaded from a third party.
- `@supabase/supabase-js`: sign-in session.
- `@sentry/browser`: error reports, only when the user allowed "technical and interaction data".

`public/page-agent.js` is our own unbundled script, injected only into pages the user grants access to.

## Notes for the reviewer

- `innerHTML` is assigned only static templates inside our own Shadow DOM roots (YouTube toolbar,
  selection toolbar, highlight bar); page text is always set through `textContent`. Slides are the one
  exception: `packages/slides/src/render.ts` builds their HTML from deck data, and every string in it
  passes through `esc()` (`packages/slides/src/text.ts`) first, so no markup from a deck reaches the page.
- The `website-bridge` content script runs only on noetixhub.com. Firefox has no
  `externally_connectable`, so it relays the website's sign-in hand-off to the background script,
  which checks the sender's origin.
- Using Noetix needs a free account at https://noetixhub.com (sign-in opens the website).
