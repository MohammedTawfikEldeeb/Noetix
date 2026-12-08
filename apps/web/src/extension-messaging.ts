declare global {
  interface Window {
    chrome?: { runtime?: { sendMessage: (extensionId: string, message: unknown) => Promise<unknown> } };
  }
}

/**
 * The Chrome Web Store and Edge Add-ons each give Noetix their own ID. The store of the current
 * browser comes first, but Edge can also run the Chrome Web Store copy, so both are tried.
 */
export function extensionIds(preferred?: string): string[] {
  const chromeId = import.meta.env.VITE_CHROME_EXTENSION_ID as string | undefined;
  const edgeId = import.meta.env.VITE_EDGE_EXTENSION_ID as string | undefined;
  const inEdge = typeof navigator !== 'undefined' && navigator.userAgent.includes('Edg/');
  const ids = [preferred, ...(inEdge ? [edgeId, chromeId] : [chromeId, edgeId])];
  return [...new Set(ids.filter((id): id is string => Boolean(id)))];
}

/**
 * Firefox has no `externally_connectable`. There the extension's website-bridge content script marks
 * the page before it loads and relays `postMessage` requests to the extension.
 */
export const hasExtensionBridge = () =>
  typeof document !== 'undefined' && document.documentElement.dataset.noetixBridge === '1';

const BRIDGE_TIMEOUT_MS = 15_000;

function sendThroughBridge(message: unknown): Promise<unknown> {
  const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => finish(() => reject(new Error('The Noetix extension did not answer.'))), BRIDGE_TIMEOUT_MS);
    const finish = (settle: () => void) => {
      window.clearTimeout(timer);
      window.removeEventListener('message', onMessage);
      settle();
    };
    const onMessage = (event: MessageEvent) => {
      const data = event.data as { source?: unknown; id?: unknown; reply?: unknown; error?: unknown } | null;
      if (event.source !== window || event.origin !== window.location.origin || data?.source !== 'noetix-extension' || data.id !== id) return;
      finish(() => (typeof data.error === 'string' ? reject(new Error(data.error)) : resolve(data.reply)));
    };
    window.addEventListener('message', onMessage);
    window.postMessage({ source: 'noetix-web', id, message }, window.location.origin);
  });
}

export const canMessageExtension = (preferred?: string) =>
  hasExtensionBridge() || (extensionIds(preferred).length > 0 && Boolean(window.chrome?.runtime?.sendMessage));

/** Resolves with the reply of the first installed ID; rejects when none of them can be reached. */
export async function sendToExtension(message: unknown, preferred?: string): Promise<unknown> {
  if (hasExtensionBridge()) return sendThroughBridge(message);
  let failure: unknown = new Error('No extension ID is configured.');
  for (const id of extensionIds(preferred)) {
    try {
      return await window.chrome!.runtime!.sendMessage(id, message);
    } catch (cause) {
      failure = cause;
    }
  }
  throw failure;
}
