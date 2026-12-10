import React from 'react';
import { createRoot } from 'react-dom/client';
import { attachExtensionErrorHandlers } from '../../shared/observability/sentry';
import { SidePanel } from './sidepanel';
import '../../styles/style.css';
import '../../styles/auth.css';
import '../../styles/theme.css';
import '../../styles/design.css';
import '../../styles/polish.css';
import '../../styles/summary.css';
import '../../styles/chat.css';
import '../../styles/editorial.css';
import '../../styles/settings.css';
import '../../styles/export.css';
import '../../styles/unified.css';
import '../../styles/pdf.css';
import '../../styles/slides.css';

attachExtensionErrorHandlers('sidepanel');

const rootElement = document.getElementById('root');

if (!rootElement) {
  throw new Error('Noetix side panel root element is missing.');
}

createRoot(rootElement).render(
  React.createElement(
    React.StrictMode,
    null,
    React.createElement(SidePanel),
  ),
);
