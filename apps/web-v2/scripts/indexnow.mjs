// Tells Bing (and the other IndexNow engines) which pages to crawl again.
// Reads the URLs from the live sitemap, so it always matches what is deployed.
// Usage: node scripts/indexnow.mjs [--dry-run]
import { readdirSync } from 'node:fs';

const SITE = 'https://noetixhub.com';
const HOST = new URL(SITE).host;
const dryRun = process.argv.includes('--dry-run');

// The key is the name of the one 32-character .txt file in public/.
const keyFile = readdirSync(new URL('../public/', import.meta.url)).find((f) => /^[0-9a-f]{32}\.txt$/.test(f));
if (!keyFile) throw new Error('No IndexNow key file in public/');
const key = keyFile.slice(0, -4);
const keyLocation = `${SITE}/${keyFile}`;

// After a push, wait until the deploy serves the key (up to 10 minutes).
async function waitForKey() {
  for (let i = 0; i < 40; i++) {
    const res = await fetch(keyLocation, { cache: 'no-store' }).catch(() => null);
    if (res?.ok && (await res.text()).trim() === key) return;
    await new Promise((r) => setTimeout(r, 15_000));
  }
  throw new Error(`${keyLocation} is not live`);
}

if (!dryRun) await waitForKey();
const sitemap = await (await fetch(`${SITE}/sitemap.xml`, { cache: 'no-store' })).text();
const urlList = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
if (!urlList.length) throw new Error('No URLs in the sitemap');

const body = { host: HOST, key, keyLocation, urlList };
if (dryRun) {
  console.log(JSON.stringify(body, null, 2));
} else {
  const res = await fetch('https://api.indexnow.org/indexnow', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify(body),
  });
  console.log(`IndexNow: ${res.status} for ${urlList.length} URLs`);
  if (res.status >= 300) {
    console.error(await res.text());
    process.exit(1);
  }
}
