/** Links into the Noetix web app (sign-in hand-off, settings). */

export const noetixWebBase = ((import.meta.env.VITE_NOETIX_WEB_URL as string | undefined) || 'http://localhost:5173').replace(/\/$/, '');

/** Opens the web sign-in page; the site hands the session back to the extension. */
export async function openSignIn(params: Record<string, string> = {}): Promise<void> {
  const url = new URL('/login', `${noetixWebBase}/`);
  url.searchParams.set('handoff', '1');
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  await chrome.tabs.create({ url: url.toString() });
}
