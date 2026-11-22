import type { Session } from '@supabase/supabase-js';
import wordmark from '../../../assets/fullword_notix_withoutbackground.png';
import appIcon from '../../../assets/n_icon_withoutbackground.png';

declare global {
  interface Window {
    chrome?: { runtime?: { sendMessage: (extensionId: string, message: unknown) => Promise<unknown> } };
  }
}

export const extensionId = import.meta.env.VITE_CHROME_EXTENSION_ID as string | undefined;
export const storeUrl = import.meta.env.VITE_CHROME_WEB_STORE_URL as string | undefined;

export async function sendSessionToExtension(session: Session) {
  const params = new URLSearchParams(window.location.search);
  if (!extensionId) throw new Error('The extension ID is not configured. Set VITE_CHROME_EXTENSION_ID in apps/web/.env and restart the website.');
  if (!window.chrome?.runtime?.sendMessage) throw new Error('This page cannot message Chrome extensions. Open Noetix in Chrome or Edge and retry.');
  try {
    const result = await window.chrome.runtime.sendMessage(extensionId, {
      type: 'NOETIX_AUTH_SUCCESS', accessToken: session.access_token,
      refreshToken: session.refresh_token, destination: params.get('destination'), contentType: params.get('contentType'),
    });
    if ((result as { ok?: boolean } | undefined)?.ok !== true) throw new Error('The extension rejected the sign-in handoff.');
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : '';
    throw new Error(`Could not connect to the configured extension (${extensionId}). Check the installed extension ID and allow ${window.location.origin} in externally_connectable, then rebuild and reload the extension.${message ? ` Browser detail: ${message}` : ''}`);
  }
}

export function Brand({ compact = false }: { compact?: boolean }) {
  return <a className={`brand${compact ? ' brand-compact' : ''}`} href="/" aria-label="Noetix home"><img src={compact ? appIcon : wordmark} alt="Noetix"/></a>;
}

export function YouTubeIcon({ size = 18 }: { size?: number }) {
  return (
    <svg width={size * 1.42} height={size} viewBox="0 0 28 20" fill="none" xmlns="http://www.w3.org/2000/svg" className="youtube-icon" aria-hidden="true">
      <path d="M27.4 3.11A3.52 3.52 0 0 0 24.93.63C22.74 0 14 0 14 0S5.26 0 3.07.63A3.52 3.52 0 0 0 .6 3.11C0 5.32 0 10 0 10s0 4.68.6 6.89a3.52 3.52 0 0 0 2.47 2.48C5.26 20 14 20 14 20s8.74 0 10.93-.63a3.52 3.52 0 0 0 2.47-2.48C28 14.68 28 10 28 10s0-4.68-.6-6.89z" fill="#FF0033" />
      <path d="M11.2 14.29 18.46 10 11.2 5.71z" fill="#fff" />
    </svg>
  );
}

export function ChromeIcon({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" className="chrome-icon" aria-hidden="true">
      <path d="M12 0C8.21 0 4.831 1.757 2.632 4.501l3.953 6.848A5.454 5.454 0 0 1 12 6.545h10.691A12 12 0 0 0 12 0z" fill="#EA4335" />
      <path d="M1.931 5.47A11.943 11.943 0 0 0 0 12c0 6.012 4.42 10.991 10.189 11.864l3.953-6.847a5.45 5.45 0 0 1-6.865-2.29z" fill="#34A853" />
      <path d="M15.273 7.636a5.446 5.446 0 0 1 1.45 7.09l.002.001h-.002l-5.344 9.257c.206.01.413.016.621.016 6.627 0 12-5.373 12-12 0-1.54-.29-3.011-.818-4.364z" fill="#FBBC05" />
      <circle cx="12" cy="12" r="5.454" fill="#ffffff" />
      <circle cx="12" cy="12" r="4.364" fill="#4285F4" />
    </svg>
  );
}

export function SiteFooter() {
  return <footer className="site-footer"><div className="wrap footer-content">
    <div className="footer-brand"><Brand/><span>Understand More. Remember Better.</span></div>
    <nav className="footer-links" aria-label="Footer">
      <a href="/#how-it-works">How it works</a><a href="/#youtube">YouTube</a><a href="/#web-pages">Web pages</a><a href="/#export">Export</a><a href="/pricing">Pricing</a><a href="/login">Sign in</a>
    </nav>
  </div></footer>;
}
