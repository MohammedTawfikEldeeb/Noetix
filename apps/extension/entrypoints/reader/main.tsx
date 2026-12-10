import React from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter';
import '@fontsource-variable/bricolage-grotesque';
import '@fontsource-variable/jetbrains-mono';
import '../../styles/app.css';
import '../../styles/pdf-text-layer.css';
import { attachExtensionErrorHandlers } from '../../shared/observability/sentry';
import { initSyncKv } from '../../shared/storage/sync-kv';
import { initTheme } from '../../shared/theme/theme';
import { initLocale } from '../../shared/i18n';

attachExtensionErrorHandlers('reader');

const rootElement = document.getElementById('root');
if (!rootElement) throw new Error('Noetix reader root element is missing.');

void (async () => {
  await initSyncKv();
  initTheme();
  await initLocale();
  const { ReaderApp } = await import('../../features/pdf/reader/ReaderApp');
  createRoot(rootElement).render(
    React.createElement(React.StrictMode, null, React.createElement(ReaderApp)),
  );
})();
