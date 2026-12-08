/**
 * Firefox has no `externally_connectable`, so the Noetix website cannot message the extension
 * directly. This script runs on the website only (wxt.config.ts sets its pages from
 * VITE_NOETIX_WEB_ORIGINS) and relays the page's `postMessage` requests to the background,
 * which checks the sender's origin exactly as it does for Chrome's external messages.
 *
 * Page → `{ source: 'noetix-web', id, message }`; reply → `{ source: 'noetix-extension', id, reply | error }`.
 */
export default defineContentScript({
  include: ['firefox'],
  // Replaced at build time by the website origins of the build mode.
  matches: ['https://noetixhub.com/*'],
  runAt: 'document_start',
  allFrames: false,
  main() {
    // Lets the website tell, before it sends anything, that a bridge is listening.
    document.documentElement.dataset.noetixBridge = '1';

    window.addEventListener('message', (event: MessageEvent) => {
      if (event.source !== window || event.origin !== window.location.origin) return;
      const data = event.data as { source?: unknown; id?: unknown; message?: unknown } | null;
      if (!data || data.source !== 'noetix-web' || typeof data.id !== 'string') return;
      const { id } = data;
      const answer = (body: { reply?: unknown; error?: string }) =>
        window.postMessage({ source: 'noetix-extension', id, ...body }, window.location.origin);
      chrome.runtime.sendMessage({ type: 'NOETIX_WEBSITE_MESSAGE', message: data.message })
        .then((reply: unknown) => answer({ reply }))
        .catch((error: unknown) => answer({ error: error instanceof Error ? error.message : String(error) }));
    });
  },
});
