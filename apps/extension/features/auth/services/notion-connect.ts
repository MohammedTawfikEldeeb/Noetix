import { connectNotion, getNotion, type NotionInfo } from '../../../shared/api/api';

export interface NotionConnectHandle {
  stop: () => void;
}

/**
 * Opens Notion's consent screen in a popup window (falling back to a tab) and polls
 * `GET /integrations/notion` + `NOETIX_NOTION_STATUS_CHANGED` until connected.
 */
export function startNotionConnect(callbacks: {
  onConnected: (info: NotionInfo) => void;
  onError: (error: unknown) => void;
  onCancel?: () => void;
}): NotionConnectHandle {
  let active = true;
  let popupWindowId: number | undefined;
  let pollTimer: number | undefined;
  let timeoutTimer: number | undefined;

  const cleanup = () => {
    active = false;
    if (pollTimer !== undefined) window.clearInterval(pollTimer);
    if (timeoutTimer !== undefined) window.clearTimeout(timeoutTimer);
    if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
      chrome.runtime.onMessage.removeListener(onMessage);
    }
    if (typeof chrome !== 'undefined' && chrome.windows?.onRemoved) {
      chrome.windows.onRemoved.removeListener(onWindowRemoved);
    }
  };

  const succeed = (info: NotionInfo) => {
    if (!active) return;
    cleanup();
    if (popupWindowId !== undefined && typeof chrome !== 'undefined' && chrome.windows?.remove) {
      void chrome.windows.remove(popupWindowId).catch(() => undefined);
    }
    callbacks.onConnected(info);
  };

  const checkNow = () => {
    if (!active) return;
    void getNotion()
      .then((info) => {
        if (info.connected) succeed(info);
      })
      .catch(() => undefined);
  };

  const onMessage = (message: { type?: string }) => {
    if (message?.type === 'NOETIX_NOTION_STATUS_CHANGED') checkNow();
  };

  const onWindowRemoved = (closedId: number) => {
    if (closedId !== popupWindowId || !active) return;
    window.setTimeout(() => {
      if (!active) return;
      void getNotion()
        .then((info) => {
          if (info.connected) succeed(info);
          else {
            cleanup();
            callbacks.onCancel?.();
          }
        })
        .catch(() => {
          cleanup();
          callbacks.onCancel?.();
        });
    }, 800);
  };

  if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
    chrome.runtime.onMessage.addListener(onMessage);
  }
  if (typeof chrome !== 'undefined' && chrome.windows?.onRemoved) {
    chrome.windows.onRemoved.addListener(onWindowRemoved);
  }

  void (async () => {
    try {
      const { authorize_url } = await connectNotion();
      if (!active) return;
      if (!authorize_url) throw new Error('Could not start the Notion connection');

      if (typeof chrome !== 'undefined' && chrome.windows?.create) {
        const win = await chrome.windows
          .create({ url: authorize_url, type: 'popup', width: 560, height: 720 })
          .catch(() => null);
        if (win?.id !== undefined) {
          popupWindowId = win.id;
        } else if (chrome.tabs?.create) {
          await chrome.tabs.create({ url: authorize_url });
        }
      } else if (typeof chrome !== 'undefined' && chrome.tabs?.create) {
        await chrome.tabs.create({ url: authorize_url });
      } else {
        window.open(authorize_url, '_blank', 'noopener,noreferrer');
      }

      if (!active) return;
      pollTimer = window.setInterval(checkNow, 1500);
      timeoutTimer = window.setTimeout(() => {
        if (!active) return;
        cleanup();
        callbacks.onCancel?.();
      }, 180_000);
    } catch (error) {
      cleanup();
      callbacks.onError(error);
    }
  })();

  return { stop: cleanup };
}
