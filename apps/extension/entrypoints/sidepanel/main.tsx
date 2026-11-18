import React from 'react';
import { createRoot } from 'react-dom/client';
import { SidePanel } from './sidepanel';
import './style.css';
import './auth.css';
import './theme.css';
import './design.css';
import './polish.css';
import './summary.css';
import './chat.css';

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
