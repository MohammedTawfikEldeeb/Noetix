import type { Session } from '@supabase/supabase-js';
import { useCallback, useEffect, useState } from 'react';
import { createHighlight, draftPassageNote } from '../../../shared/api/api';
import { StudyPanel, type AskRequest, type NoteDraft, type PanelTab } from '../../../shared/components/StudyPanel';
import { SummaryStart } from '../../../shared/components/SummaryStart';
import { t } from '../../../shared/i18n';
import { LogoMark, Wordmark } from '../../../shared/ui/Logo';
import { IconDownload, IconExternal, IconPdf, IconRefresh, IconSettings, IconUpload, PdfMark } from '../../../shared/ui/icons';
import { ErrorNote, Skeleton, Stage, toast } from '../../../shared/ui/ui';
import { getActiveTab, getActiveTabId } from '../../../shared/utils/tabs';
import { canonicalUrl, readerSource } from '../../../shared/utils/url';
import { AccountSettings } from '../../auth/components/AccountSettings';
import { CostTag, CreditMeter } from '../../credits/components/Credits';
import { itemChars, refreshCredits } from '../../credits/services/credits.store';
import { ExportDialog } from '../../exports/components/ExportDialog';
import { subscribeWebpageEvents } from '../../webpage/services/webpage-events';
import { usePdfStudy } from '../hooks/usePdfStudy';
import { followReaderSelection, openReaderHome, publishHighlights, READER_GOTO_MESSAGE, readerUrl } from '../reader/reader-bridge';
import { PDF_OPEN_MESSAGE } from '../services/pdf-menu';
import { urlAtPage } from '../utils/pdf-text';

const quoteFor = (text: string) => (text.length > 600 ? `${text.slice(0, 600)}…` : text);

export function PdfPanel({
  page,
  session,
  summaryType,
}: {
  page: { url: string; title: string };
  session: Session;
  apiBase?: string;
  outputLanguage?: string;
  summaryType: string;
}) {
  const study = usePdfStudy(page.url, page.title, true, summaryType);
  const [tab, setTab] = useState<PanelTab>('summary');
  const [inReader, setInReader] = useState(false);
  const [ask, setAsk] = useState<AskRequest>(null);
  const [noteDraft, setNoteDraft] = useState<NoteDraft>(null);
  const [slidesTrigger, setSlidesTrigger] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === 'visible') void refreshCredits();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  // Track whether active tab is Noetix Reader or Chrome's built-in viewer.
  useEffect(() => {
    const check = () =>
      void getActiveTab()
        .then((tabInfo) => setInReader(Boolean(readerSource(tabInfo?.url))))
        .catch(() => undefined);
    check();
    const onUpdated = (_id: number, change: { url?: string; status?: string }) => {
      if (change.url || change.status === 'complete') check();
    };
    chrome.tabs.onUpdated.addListener(onUpdated);
    return () => chrome.tabs.onUpdated.removeListener(onUpdated);
  }, []);

  // Toolbar button permission grant notification.
  useEffect(() => {
    const onMessage = (message: { type?: string; url?: string }) => {
      if (message?.type !== 'NOETIX_PAGE_ACTIVATED' || !message.url) return;
      try {
        if (canonicalUrl(message.url) !== canonicalUrl(page.url)) return;
      } catch {
        return;
      }
      study.setAccess('granted');
      void study.load();
    };
    chrome.runtime.onMessage.addListener(onMessage);
    return () => chrome.runtime.onMessage.removeListener(onMessage);
  }, [page.url, study]);

  // Publish highlights to Noetix Reader when open.
  useEffect(() => {
    if (study.item) void publishHighlights(page.url, study.highlights);
  }, [study.highlights, study.item, page.url]);

  // Selection actions from Noetix Reader or PDF context menu.
  useEffect(() => {
    void chrome.runtime.sendMessage({ type: PDF_OPEN_MESSAGE, url: page.url }).catch(() => undefined);
    return subscribeWebpageEvents(page.url, {
      onSelectionAction: (action) => {
        const text = action.selectedText;
        if (!text || !study.item) return;
        if (action.action === 'highlight' && action.color) {
          void createHighlight(
            study.item.id,
            text,
            (action.anchorData as Record<string, string>) ?? {},
            action.color,
          )
            .then((saved) => {
              study.setHighlights((rows) =>
                rows.some((r) => r.id === saved.id) ? rows.map((r) => (r.id === saved.id ? saved : r)) : [saved, ...rows],
              );
              toast(t('Highlighted.'));
            })
            .catch((e) => study.setError(e));
        } else if (action.action === 'summary') {
          setTab('chat');
          setAsk({ id: Date.now(), text: t('Explain this part simply:\n\n“{text}”', { text: quoteFor(text) }) });
        } else if (action.action === 'note') {
          setTab('notes');
          setNoteDraft({ id: Date.now(), quote: text, at: null });
        } else if (action.action === 'chat') {
          setTab('chat');
          setAsk({
            id: Date.now(),
            text: t('About this passage: “{text}”\n\nWhat does it mean, and why does it matter here?', { text: quoteFor(text) }),
          });
        }
      },
      onActivated: () => undefined,
      onPermissionDenied: () => undefined,
    });
  }, [page.url, study]);

  // Follow selection in reader while Notes tab is open.
  useEffect(() => {
    if (tab !== 'notes' || !inReader) return;
    return followReaderSelection(page.url, (text) => {
      if (text) setNoteDraft((cur) => (cur?.quote === text ? cur : { id: Date.now(), quote: text, at: null }));
    });
  }, [tab, inReader, page.url]);

  const jumpToPage = useCallback(
    (pageNumber: number) => {
      void getActiveTab().then((active) => {
        if (active?.id === undefined) return;
        if (readerSource(active.url)) {
          void chrome.runtime.sendMessage({ type: READER_GOTO_MESSAGE, src: page.url, page: pageNumber }).catch(() => undefined);
        } else {
          void chrome.tabs.update(active.id, { url: urlAtPage(study.viewerUrl, pageNumber) });
        }
      });
    },
    [page.url, study.viewerUrl],
  );

  const openInReader = () => {
    void getActiveTabId().then((tabId) => {
      if (tabId !== undefined) void chrome.tabs.update(tabId, { url: readerUrl(page.url) });
    });
  };

  return (
    <div className="ext-sidepanel">
      <header className="ext-topbar">
        <span className="ext-brand">
          <LogoMark size={22} />
          <Wordmark />
        </span>
        <div className="ext-topbar-actions">
          <button
            type="button"
            className="icon-btn sm"
            onClick={() => void openReaderHome()}
            title={t('Open PDF Reader')}
            aria-label={t('Open PDF Reader')}
          >
            <IconUpload size={15} />
          </button>
          <button
            type="button"
            className="icon-btn sm"
            disabled={!study.item}
            onClick={() => setExporting(true)}
            title={t('Export')}
            aria-label={t('Export')}
          >
            <IconDownload size={15} />
          </button>
          <button
            type="button"
            className="icon-btn sm"
            onClick={() => setSettingsOpen(true)}
            title={t('Preferences')}
            aria-label={t('Preferences')}
          >
            <IconSettings size={15} />
          </button>
        </div>
      </header>

      <div className="ext-source">
        <PdfMark size={18} />
        <h1 className="ext-source-title" title={study.title} dir="auto">
          {study.title}
        </h1>
        {!inReader && study.access === 'granted' && (
          <button type="button" className="chip sm" onClick={openInReader} title={t('Open in Noetix Reader')}>
            <IconExternal size={13} />
            {t('Reader')}
          </button>
        )}
      </div>

      {study.unread.length > 0 && study.access === 'granted' && (
        <div className="ext-ocr-banner">
          <span>
            {study.scanning
              ? t('Reading scanned pages ({done} of {total})…', { done: study.scanning.done, total: study.scanning.total })
              : t('{n} scanned pages have no text yet.', { n: study.unread.length })}
          </span>
          <button type="button" className="btn sm primary" disabled={Boolean(study.scanning)} onClick={() => void study.scanPages()}>
            {study.scanning ? <span className="spinner" /> : t('Scan pages')}
            <CostTag action="ocr_page" />
          </button>
        </div>
      )}

      {study.access === 'file-setting' ? (
        <main className="ext-empty-state">
          <span className="study-icon">
            <IconPdf size={26} />
          </span>
          <h2>{t('Allow file access')}</h2>
          <p>{t('Turn on “Allow access to file URLs” in Chrome extension settings, or open the file in the Noetix PDF Reader.')}</p>
          <button type="button" className="btn primary" onClick={() => void openReaderHome()}>
            <IconUpload size={16} />
            {t('Open PDF Reader')}
          </button>
        </main>
      ) : study.access === 'needed' ? (
        <main className="ext-empty-state">
          <span className="study-icon">
            <IconPdf size={26} />
          </span>
          <h2>{t('Allow Noetix to read this PDF')}</h2>
          <p>{t('Grant permission for this site so Noetix can extract pages, summarize, and answer questions.')}</p>
          <button type="button" className="btn primary" onClick={() => void study.grantAccess()}>
            {t('Allow access')}
          </button>
        </main>
      ) : (
        <StudyPanel
          embedded
          item={study.item}
          tab={tab}
          onTab={setTab}
          sourceWord="pdf"
          onJumpPage={jumpToPage}
          notes={study.notes}
          onNotes={study.setNotes}
          onDraftAbout={async (text) => (study.item ? (await draftPassageNote(study.item.id, text)).body : '')}
          ask={ask}
          onMakeSlides={() => {
            setTab('slides');
            setSlidesTrigger((n) => n + 1);
          }}
          slidesMakeTrigger={slidesTrigger}
          noteDraft={noteDraft}
          highlights={study.highlights}
          onHighlights={study.setHighlights}
          onAskAbout={(text) => {
            setTab('chat');
            setAsk({
              id: Date.now(),
              text: t('About this passage: “{text}”\n\nWhat does it mean, and why does it matter here?', { text: quoteFor(text) }),
            });
          }}
          onNoteAbout={(text) => {
            setTab('notes');
            setNoteDraft({ id: Date.now(), quote: text, at: null });
          }}
          summary={study.summary}
          summaryTools={
            !study.summary.busy && (
              <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
                <div className="chips tight">
                  {(['quick', 'detailed'] as const).map((k) => (
                    <button
                      key={k}
                      type="button"
                      className={`chip sm${study.sumStyle === k ? ' on' : ''}`}
                      onClick={() => void study.summarize(true, k)}
                    >
                      {k === 'quick' ? t('Quick') : t('Detailed')}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  className="icon-btn sm"
                  aria-label={t('Write the summary again')}
                  title={t('Write it again')}
                  onClick={() => void study.summarize(true)}
                >
                  <IconRefresh size={15} />
                </button>
              </div>
            )
          }
          summaryEmpty={
            study.error ? (
              <div style={{ padding: 12 }}>
                <ErrorNote error={study.error} />
              </div>
            ) : study.reading ? (
              <Stage text={t('Reading page {done} of {total}…', { done: study.reading.done, total: study.reading.total || '…' })} />
            ) : !study.item ? (
              <Skeleton shape="text" count={4} />
            ) : (
              <SummaryStart
                title={t('Summarize this PDF')}
                text={t('The main ideas, chapter by chapter, with page numbers.')}
                styles={[
                  { id: 'quick', label: t('Quick'), hint: t('The main ideas in brief') },
                  { id: 'detailed', label: t('Detailed'), hint: t('Chapter by chapter, with page numbers') },
                ]}
                initial={study.sumStyle}
                chars={itemChars(study.item)}
                onStart={(style) => {
                  setTab('summary');
                  void study.summarize(false, style);
                }}
              />
            )
          }
        />
      )}

      <footer className="ext-foot">
        <CreditMeter collapsed onOpenAccount={() => setSettingsOpen(true)} />
      </footer>

      {exporting && study.item && (
        <ExportDialog
          item={study.item}
          title={study.title}
          summary={study.summary.text}
          notes={study.notes}
          highlights={study.highlights}
          onClose={() => setExporting(false)}
        />
      )}

      <AccountSettings open={settingsOpen} onClose={() => setSettingsOpen(false)} session={session} />
    </div>
  );
}
