import { useCallback, useEffect, useRef, useState } from 'react';
import { readerSourceParam } from '../../../shared/utils/url';
import { PdfReader } from './PdfReader';
import { PdfUploadView } from './PdfUploadView';
import { readerHomeUrl, readerUrl } from './reader-bridge';

const readSourceFromLocation = () =>
  readerSourceParam(new URLSearchParams(window.location.search).get('src'));

/**
 * Single-page shell for `reader.html`: switches seamlessly between the Upload Hub / local
 * library and `PdfReader` via History API so the Noetix side panel stays open and in sync.
 */
export function ReaderApp() {
  const [source, setSource] = useState<string | null>(readSourceFromLocation);
  const tabId = useRef<number | undefined>(undefined);

  useEffect(() => {
    void chrome.tabs.getCurrent().then((tab) => {
      tabId.current = tab?.id;
    }).catch(() => undefined);

    const onPopState = () => setSource(readSourceFromLocation());
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const syncPanelTab = useCallback((url: string) => {
    if (tabId.current === undefined) return;
    void chrome.storage.session.set({
      noetixActiveWebPage: { tabId: tabId.current, url },
    }).catch(() => undefined);
  }, []);

  const openPanel = useCallback(() => {
    if (tabId.current === undefined) return;
    // sidePanel.open() must run synchronously inside the user gesture.
    void chrome.sidePanel.open({ tabId: tabId.current }).catch(() => undefined);
    syncPanelTab(window.location.href);
  }, [syncPanelTab]);

  const openSource = useCallback((nextSrc: string) => {
    const nextUrl = readerUrl(nextSrc);
    window.history.pushState(null, '', nextUrl);
    syncPanelTab(nextUrl);
    setSource(nextSrc);
  }, [syncPanelTab]);

  const openLibrary = useCallback(() => {
    const home = readerHomeUrl();
    window.history.pushState(null, '', home);
    syncPanelTab(home);
    window.document.title = 'Noetix PDF Reader';
    setSource(null);
  }, [syncPanelTab]);

  if (!source) {
    return <PdfUploadView onOpenPdf={openSource} onOpenPanel={openPanel} />;
  }

  return (
    <PdfReader
      key={source}
      src={source}
      onOpenLibrary={openLibrary}
      onSwitchSource={openSource}
    />
  );
}
