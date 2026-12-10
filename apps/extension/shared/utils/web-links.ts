import { noetixWebBase } from '../../features/auth/services/web-app';

/** Opens an external URL in a new browser tab, falling back to `window.open`. */
export function openExternalUrl(url: string): void {
  try {
    if (typeof chrome !== 'undefined' && chrome.tabs?.create) {
      void chrome.tabs.create({ url }).catch(() => {
        if (typeof window !== 'undefined') window.open(url, '_blank', 'noopener,noreferrer');
      });
      return;
    }
  } catch {
    /* fallback below */
  }
  if (typeof window !== 'undefined') {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
}

/** Opens a route on the Noetix web app (e.g. `/pricing`, `/pricing#credits`, `/slides/123`). */
export function openWebPath(path: string): void {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  openExternalUrl(`${noetixWebBase}${normalized}`);
}
