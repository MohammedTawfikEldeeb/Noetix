import { useEffect, useState } from 'react';

declare global {
  interface Window {
    chrome?: { runtime?: { sendMessage: (extensionId: string, message: unknown) => Promise<unknown> } };
  }
}

/** Chrome Web Store and Edge Add-ons ids; Edge can run either copy, so both are tried. */
function extensionIds(): string[] {
  const chromeId = import.meta.env.VITE_CHROME_EXTENSION_ID as string | undefined;
  const edgeId = import.meta.env.VITE_EDGE_EXTENSION_ID as string | undefined;
  const inEdge = navigator.userAgent.includes('Edg/');
  return [...new Set((inEdge ? [edgeId, chromeId] : [chromeId, edgeId]).filter((id): id is string => Boolean(id)))];
}

/** Firefox has no externally_connectable: the extension marks the page and relays postMessage. */
const hasBridge = () => document.documentElement.dataset.noetixBridge === '1';

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([p, new Promise<T>((_, reject) => window.setTimeout(() => reject(new Error('timeout')), ms))]);
}

/** True when the Noetix extension answers a status ping from this page. */
export async function extensionInstalled(): Promise<boolean> {
  if (hasBridge()) return true;
  const send = window.chrome?.runtime?.sendMessage;
  if (!send) return false;
  for (const id of extensionIds()) {
    try {
      await withTimeout(Promise.resolve(send.call(window.chrome!.runtime, id, { type: 'NOETIX_AUTH_STATUS' })), 1500);
      return true;
    } catch {
      /* not this id */
    }
  }
  return false;
}

/** Checks now and every few seconds, so the page updates once the extension is added. */
export function useExtensionInstalled(): boolean | null {
  const [installed, setInstalled] = useState<boolean | null>(null);
  useEffect(() => {
    let alive = true;
    const check = () => extensionInstalled().then((v) => { if (alive) setInstalled(v); });
    void check();
    const t = window.setInterval(() => { if (!document.hidden) void check(); }, 4000);
    return () => { alive = false; window.clearInterval(t); };
  }, []);
  return installed;
}
