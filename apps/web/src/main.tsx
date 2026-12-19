import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter';
import '@fontsource-variable/bricolage-grotesque';
import '@fontsource-variable/jetbrains-mono';
import './styles/app.css';
import { initLocale } from './i18n';

// The language is loaded before any page module runs, so their text is already translated.
void initLocale().then(async () => {
  const [{ App }, { AuthProvider }, { RouterProvider }] = await Promise.all([import('./App'), import('./lib/auth'), import('./lib/router')]);
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <RouterProvider>
        <AuthProvider>
          <App />
        </AuthProvider>
      </RouterProvider>
    </StrictMode>,
  );
});
