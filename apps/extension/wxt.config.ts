import { defineConfig } from 'wxt';

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  manifest: {
    name: 'Noetix',
    description: 'Understand more. Remember better.',
    version: '0.1.0',
    permissions: ['sidePanel', 'activeTab', 'storage', 'clipboardWrite', 'identity'],
    host_permissions: ['http://127.0.0.1:8000/*'],
    optional_host_permissions: ['https://*/*'],
    action: { default_title: 'Open Noetix' },
    side_panel: { default_path: 'sidepanel.html' },
  },
});
