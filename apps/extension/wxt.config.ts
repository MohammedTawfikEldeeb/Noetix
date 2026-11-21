import { defineConfig } from 'wxt';

const buildEnv = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
const externalWebOrigins: string[] = (buildEnv?.NOETIX_WEB_ORIGINS || 'http://localhost:5173,http://127.0.0.1:5173,https://noetix.app')
  .split(',')
  .map((origin) => origin.trim().replace(/\/$/, ''))
  .filter(Boolean);

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  manifest: {
    name: 'Noetix',
    description: 'Understand more. Remember better.',
    version: '0.1.0',
    permissions: ['sidePanel', 'activeTab', 'storage', 'clipboardWrite', 'identity', 'scripting'],
    externally_connectable: { matches: externalWebOrigins.map((origin) => `${origin}/*`) },
    host_permissions: ['http://127.0.0.1:8000/*'],
    optional_host_permissions: ['http://*/*', 'https://*/*'],
    // Requested on the first Markdown/TXT export, to save into Downloads/Noetix/… folders.
    optional_permissions: ['downloads'],
    action: { default_title: 'Open Noetix' },
    side_panel: { default_path: 'sidepanel.html' },
  },
});
