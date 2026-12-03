/** Where the Noetix API lives. Its own file, so a page that needs it does not pull in another page. */
export function getApiBase(): string {
  const envBase = (import.meta.env.VITE_NOETIX_API_BASE as string | undefined)?.trim();
  if (envBase) return envBase.replace(/\/$/, '');
  const host = typeof window !== 'undefined' && window.location.hostname === 'localhost' ? 'localhost' : '127.0.0.1';
  return `http://${host}:8000/api/v1`;
}
