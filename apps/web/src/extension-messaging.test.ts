import { afterEach, describe, expect, it, vi } from 'vitest';
import { extensionIds, sendToExtension } from './extension-messaging';

function setUp(userAgent: string, installed: string[]) {
  vi.stubEnv('VITE_CHROME_EXTENSION_ID', 'chrome-id');
  vi.stubEnv('VITE_EDGE_EXTENSION_ID', 'edge-id');
  vi.stubGlobal('navigator', { userAgent });
  const sendMessage = vi.fn(async (id: string) => {
    if (!installed.includes(id)) throw new Error('Could not establish connection.');
    return { ok: true, from: id };
  });
  vi.stubGlobal('window', { chrome: { runtime: { sendMessage } } });
  return sendMessage;
}

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('extension messaging', () => {
  it('tries the current browser store first', () => {
    setUp('Chrome/140.0 Safari/537.36', []);
    expect(extensionIds()).toEqual(['chrome-id', 'edge-id']);
    setUp('Chrome/140.0 Safari/537.36 Edg/140.0', []);
    expect(extensionIds()).toEqual(['edge-id', 'chrome-id']);
  });

  it('reaches the Chrome Web Store copy installed in Edge', async () => {
    const sendMessage = setUp('Edg/140.0', ['chrome-id']);
    await expect(sendToExtension({})).resolves.toEqual({ ok: true, from: 'chrome-id' });
    expect(sendMessage).toHaveBeenCalledTimes(2);
  });

  it('sends only once when the first ID answers', async () => {
    const sendMessage = setUp('Edg/140.0', ['edge-id', 'chrome-id']);
    await sendToExtension({});
    expect(sendMessage).toHaveBeenCalledTimes(1);
  });

  it('rejects when no copy is installed', async () => {
    setUp('Chrome/140.0', []);
    await expect(sendToExtension({})).rejects.toThrow('Could not establish connection.');
  });

  it('goes through the Firefox bridge when the extension marked the page', async () => {
    const listeners = new Set<(event: unknown) => void>();
    const fakeWindow = {
      location: { origin: 'https://noetixhub.com' },
      setTimeout, clearTimeout,
      addEventListener: (_: string, listener: (event: unknown) => void) => listeners.add(listener),
      removeEventListener: (_: string, listener: (event: unknown) => void) => listeners.delete(listener),
      // Plays the bridge content script: answers each request with the extension's reply.
      postMessage: (data: { source: string; id: string; message: unknown }) => {
        if (data.source !== 'noetix-web') return;
        const reply = { source: 'noetix-extension', id: data.id, reply: { ok: true, echoed: data.message } };
        queueMicrotask(() => listeners.forEach((listener) => listener({ source: fakeWindow, origin: 'https://noetixhub.com', data: reply })));
      },
    };
    vi.stubGlobal('window', fakeWindow);
    vi.stubGlobal('document', { documentElement: { dataset: { noetixBridge: '1' } } });
    await expect(sendToExtension({ type: 'NOETIX_AUTH_STATUS' })).resolves.toEqual({ ok: true, echoed: { type: 'NOETIX_AUTH_STATUS' } });
    expect(listeners.size).toBe(0);
  });
});
