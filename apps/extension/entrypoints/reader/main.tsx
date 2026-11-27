import React from 'react';
import { createRoot } from 'react-dom/client';
import { PdfReader } from '../../features/pdf/reader/PdfReader';
import { readerSourceParam } from '../../shared/utils/url';
import 'pdfjs-dist/web/pdf_viewer.css';
import '../../styles/reader.css';

const rootElement = document.getElementById('root');
if (!rootElement) throw new Error('Noetix reader root element is missing.');

const source = readerSourceParam(new URLSearchParams(window.location.search).get('src'));

createRoot(rootElement).render(
  React.createElement(
    React.StrictMode,
    null,
    source
      ? React.createElement(PdfReader, { src: source })
      : React.createElement('p', { className: 'reader-state' }, 'Open a PDF from the Noetix side panel.'),
  ),
);
