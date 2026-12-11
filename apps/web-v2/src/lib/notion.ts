import { useEffect, useState } from 'react';
import { t } from '../i18n';
import { connectNotion, disconnectNotion, getNotion, type NotionInfo } from './api';
import { apiBase } from './supabase';

/**
 * The Notion connection, shared by the sidebar and the Apps page: read once, and updated for
 * every reader when it is connected or disconnected here.
 */
let current: NotionInfo | null = null;
let loading: Promise<void> | null = null;
const listeners = new Set<(n: NotionInfo | null) => void>();
const publish = (n: NotionInfo | null) => { current = n; listeners.forEach((l) => l(n)); };

export function refreshNotion(): Promise<void> {
  loading ??= getNotion().then(publish).catch(() => publish({ connected: false })).finally(() => { loading = null; });
  return loading;
}

export function useNotion(enabled = true): NotionInfo | null {
  const [info, setInfo] = useState(current);
  useEffect(() => {
    if (!enabled) return;
    listeners.add(setInfo);
    if (!current) void refreshNotion();
    else setInfo(current);
    return () => { listeners.delete(setInfo); };
  }, [enabled]);
  return info;
}

export async function unlinkNotion(): Promise<void> {
  await disconnectNotion();
  publish({ connected: false });
}

/**
 * Opens Notion's consent screen in a small window and resolves once the connection shows up
 * (or the window is closed without it). Call it inside the click, so the window is not blocked.
 */
export function linkNotion(): Promise<boolean> {
  const popup = window.open('', 'noetix-notion', 'popup,width=560,height=720');
  return new Promise((resolve, reject) => {
    connectNotion().then(({ authorize_url }) => {
      if (!authorize_url) throw new Error(t('Could not start the Notion connection'));
      if (!popup) { window.location.assign(authorize_url); return; }
      popup.location.href = authorize_url;
      let finished = false;
      const finish = (ok: boolean) => {
        if (finished) return;
        finished = true;
        window.removeEventListener('message', onMessage);
        window.clearInterval(poll);
        void refreshNotion().then(() => resolve(ok));
      };
      const apiOrigin = new URL(apiBase()).origin;
      const onMessage = (e: MessageEvent) => {
        if (e.origin === apiOrigin && (e.data as { type?: string } | null)?.type === 'NOETIX_NOTION_CONNECTED') finish(true);
      };
      window.addEventListener('message', onMessage);
      const poll = window.setInterval(() => {
        getNotion().then((n) => { if (n.connected) finish(true); }).catch(() => undefined);
        if (popup.closed) window.setTimeout(() => getNotion().then((n) => finish(n.connected)).catch(() => finish(false)), 800);
      }, 1500);
    }).catch((e) => { popup?.close(); reject(e); });
  });
}
