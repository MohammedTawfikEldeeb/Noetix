import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;
export const supabaseConfigured = Boolean(url && key);

export const supabase = createClient(url || 'http://127.0.0.1:54321', key || 'missing-publishable-key', {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce' },
});

/** Where the Noetix API lives. */
export function apiBase(): string {
  const envBase = (import.meta.env.VITE_NOETIX_API_BASE as string | undefined)?.trim();
  if (envBase) return envBase.replace(/\/$/, '');
  return 'http://127.0.0.1:8000/api/v1';
}

export const CHROME_STORE_URL =
  (import.meta.env.VITE_CHROME_WEB_STORE_URL as string | undefined)?.trim() ||
  'https://chromewebstore.google.com/detail/hckcigeceaokohhaefbecgfpmhbmjhdh';
export const EDGE_STORE_URL = (import.meta.env.VITE_EDGE_ADDONS_URL as string | undefined)?.trim() || '';
export const FIREFOX_STORE_URL = (import.meta.env.VITE_FIREFOX_ADDONS_URL as string | undefined)?.trim() || '';

/**
 * Whether the browser extension is offered on the site. Off while the new extension is being built:
 * install buttons become "coming soon" and web pages (which need the extension) are hidden.
 * Set VITE_EXTENSION_LIVE=true to bring it all back.
 */
export const EXTENSION_LIVE = (import.meta.env.VITE_EXTENSION_LIVE as string | undefined)?.trim() === 'true';
