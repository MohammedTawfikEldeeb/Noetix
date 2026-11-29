import React from 'react';
import { createRoot } from 'react-dom/client';
import { attachExtensionErrorHandlers } from '../../shared/observability/sentry';
import { ReaderApp } from '../../features/pdf/reader/ReaderApp';
import 'pdfjs-dist/web/pdf_viewer.css';
import '../../styles/reader.css';

attachExtensionErrorHandlers('reader');

const rootElement = document.getElementById('root');
if (!rootElement) throw new Error('Noetix reader root element is missing.');

createRoot(rootElement).render(
  React.createElement(
    React.StrictMode,
    null,
    React.createElement(ReaderApp),
  ),
);
