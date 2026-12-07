import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import { isForThisPanel, panelTabId } from '../../../shared/utils/side-panel';
import { getActiveTab } from '../../../shared/utils/tabs';
import { classifyPage } from '../../../shared/utils/url';
import type { PageInfo } from '../types/content.types';

/**
 * Tracks the page in the panel's own tab (URL, title, YouTube/webpage/unsupported),
 * following in-tab navigation and SPA navigations reported by the page agent.
 */
export function useActivePage(): [PageInfo | undefined, Dispatch<SetStateAction<PageInfo | undefined>>] {
  const [page, setPage] = useState<PageInfo>();

  useEffect(() => {
    let currentTabId: number | undefined;
    const readTab = (tabId: number) => {
      currentTabId = tabId;
      void chrome.tabs.get(tabId).then((tab) => {
        const url = tab.url ?? tab.pendingUrl;
        if (url) setPage(classifyPage(url, tab.title ?? ''));
      }).catch(() => undefined); // The tab may have closed meanwhile.
    };
    void getActiveTab().then((tab) => { if (tab?.id !== undefined) readTab(tab.id); });

    const onActivated = (info: { tabId: number }) => { if (panelTabId === undefined) readTab(info.tabId); };
    const onUpdated = (tabId: number, change: { url?: string; title?: string }, tab: chrome.tabs.Tab) => {
      if (tabId !== currentTabId || !(change.url || change.title)) return;
      const url = tab.url ?? tab.pendingUrl;
      if (url) setPage(classifyPage(url, tab.title ?? ''));
    };
    const onMessage = (message: { type?: string; url?: string; title?: string }, sender?: chrome.runtime.MessageSender) => {
      if (!isForThisPanel(sender?.tab?.id)) return;
      if (message?.type === 'NOETIX_WEBPAGE_NAVIGATED' && message.url) setPage(classifyPage(message.url, message.title ?? ''));
    };
    chrome.tabs.onActivated.addListener(onActivated);
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.runtime.onMessage.addListener(onMessage);
    return () => {
      chrome.tabs.onActivated.removeListener(onActivated);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.runtime.onMessage.removeListener(onMessage);
    };
  }, []);

  return [page, setPage];
}
