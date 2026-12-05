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

export const canMessageExtension = (preferred?: string) =>
  extensionIds(preferred).length > 0 && Boolean(window.chrome?.runtime?.sendMessage);

/** Resolves with the reply of the first installed ID; rejects when none of them can be reached. */
export async function sendToExtension(message: unknown, preferred?: string): Promise<unknown> {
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
