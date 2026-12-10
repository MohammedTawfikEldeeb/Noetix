// Builds .output/chrome-mv3-store-id: the production build with the Chrome Web Store public key,
// so it loads unpacked under the store's extension ID. For local testing only; never upload it.
import { spawnSync } from 'node:child_process';

const result = spawnSync('npx', ['wxt', 'build'], {
  stdio: 'inherit',
  shell: true,
  env: { ...process.env, NOETIX_STORE_ID_BUILD: '1' },
});
process.exit(result.status ?? 1);
