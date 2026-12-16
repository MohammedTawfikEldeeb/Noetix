import type { Session } from '@supabase/supabase-js';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ApiError,
  createHighlight,
  draftPassageNote,
  getItem,
  saveWebpage,
  streamWebpageSummary,
  type Highlight,
  type ItemDetail,
  type Note,
} from '../../../shared/api/api';
import { StudyPanel, type AskRequest, type NoteDraft, type PanelTab, type SummaryState } from '../../../shared/components/StudyPanel';
import { SummaryStart } from '../../../shared/components/SummaryStart';
import { useSummaryMemory } from '../../../shared/components/useSummaryMemory';
import { t } from '../../../shared/i18n';
import type { HighlightColor } from '../../../shared/ui/SelectionMenu';
import { IconDownload, IconGlobe, IconRefresh, IconSettings, IconUpload, WebMark } from '../../../shared/ui/icons';
import { ErrorNote, Skeleton, Stage, toast } from '../../../shared/ui/ui';
import { errorMessage } from '../../../shared/utils/guards';
import { canonicalUrl } from '../../../shared/utils/url';
import { AccountSettings } from '../../auth/components/AccountSettings';
import { readContentCache } from '../../content/cache/content-cache.client';
import { CreditMeter } from '../../credits/components/Credits';
import { itemChars, refreshCredits } from '../../credits/services/credits.store';
import { ExportDialog } from '../../exports/components/ExportDialog';
import { openWebPath } from '../../../shared/utils/web-links';
import { openReaderHome } from '../../pdf/reader/reader-bridge';
import { isPdfResponse } from '../../pdf/services/pdf-access';
import { showablePageSummary, webpageContentHash, webpageIdentity, webpageResourceKey } from '../cache/webpage-cache';
import { extractActivePage, hasSiteAccess, restorePageHighlights, SiteAccessError, TextCaptureError } from '../services/page-agent.client';
import { subscribeWebpageEvents } from '../services/webpage-events';
import type { WebPage } from '../types/webpage.types';

const quoteFor = (text: string) => (text.length > 600 ? `${text.slice(0, 600)}…` : text);

export function WebPagePanel({
  page,
  session,
  summaryType,
  outputLanguage,
  onPdfDetected,
}: {
  page: Pick<WebPage, 'url' | 'title'>;
  session: Session;
  apiBase?: string;
  outputLanguage: string;
  summaryType: string;
  onPdfDetected?: () => void;
}) {
  const [tab, setTab] = useState<PanelTab>('summary');
  const [busy, setBusy] = useState(false);
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [textCaptureFailed, setTextCaptureFailed] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [item, setItem] = useState<ItemDetail | null>(null);
  const [title, setTitle] = useState(page.title);
  const [summary, setSummary] = useState<SummaryState>({ text: '', busy: false, stage: '', error: null });
  const [sumStyle, setSumStyle] = useState<'quick' | 'detailed'>(summaryType === 'quick' ? 'quick' : 'detailed');
  const [notes, setNotes] = useState<Note[]>([]);
  const [highlights, setHighlights] = useState<Highlight[]>([]);
  const [ask, setAsk] = useState<AskRequest>(null);
  const [noteDraft, setNoteDraft] = useState<NoteDraft>(null);
  const [slidesTrigger, setSlidesTrigger] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const tabIdRef = useRef<number | undefined>(undefined);
  const startedSummaryRef = useRef(false);
  const processedActions = useRef(new Set<string>());
  const recallSummary = useSummaryMemory(item, sumStyle, summary);

  const pageUrl = (() => {
    try {
      return canonicalUrl(page.url);
    } catch {
      return page.url;
    }
  })();

  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === 'visible') void refreshCredits();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  const activate = useCallback(
    async (force = false, skipPermissionCheck = false) => {
      if (busy && !force) return;
      setBusy(true);
      setError(null);
      setPermissionDenied(false);
      setTextCaptureFailed(false);
      try {
        const { tabId, page: extracted } = await extractActivePage(page.url, { skipPermissionCheck });
        tabIdRef.current = tabId;
        const pageTitle = extracted.title || page.title;
        setTitle(pageTitle);
        const [{ url: normalized, pageId }, contentHash] = await Promise.all([
          webpageIdentity(extracted.url || pageUrl),
          webpageContentHash(extracted.text),
        ]);

        // Instant paint from local cache while backend revalidates.
        const cache = await readContentCache(session.user.id, webpageResourceKey(pageId)).catch(() => null);
        const artifacts = cache?.artifacts?.value;
        const userData = cache?.userData?.value;
        if (artifacts?.webpage || userData) {
          const shown = showablePageSummary(artifacts, { summaryType: sumStyle, language: outputLanguage });
          if (shown?.text && !startedSummaryRef.current) {
            setSummary((s) => (s.text ? s : { ...s, text: shown.text }));
          }
          if (userData) {
            setNotes(userData.notes);
            setHighlights(userData.highlights);
            await restorePageHighlights(userData.highlights, tabId);
          }
        }

        const existing = await getItem('webpage', pageId).catch((e) => {
          if (e instanceof ApiError && e.status === 404) return null;
          throw e;
        });
        const saved =
          existing && artifacts?.webpage?.contentHash === contentHash
            ? existing
            : await saveWebpage({ url: normalized, title: pageTitle, extractedText: extracted.text });

        setItem(saved);
        setNotes(saved.notes);
        setHighlights(saved.highlights);
        if (saved.summary?.text && !startedSummaryRef.current) {
          setSummary((s) => ({ ...s, text: saved.summary!.text }));
          setSumStyle(saved.summary.type === 'quick' ? 'quick' : 'detailed');
        }
        await restorePageHighlights(saved.highlights, tabId);
      } catch (cause) {
        if (cause instanceof SiteAccessError) {
          setPermissionDenied(true);
        } else if (cause instanceof TextCaptureError) {
          if (onPdfDetected) {
            void isPdfResponse(page.url).then((isPdf) => {
              if (isPdf) onPdfDetected();
            });
          }
          setTextCaptureFailed(true);
        } else {
          setError(cause);
        }
      } finally {
        setBusy(false);
      }
    },
    [busy, page.url, page.title, pageUrl, session.user.id, sumStyle, outputLanguage, onPdfDetected],
  );

  useEffect(() => {
    startedSummaryRef.current = false;
    setItem(null);
    setNotes([]);
    setHighlights([]);
    setSummary({ text: '', busy: false, stage: '', error: null });
    setTitle(page.title);
    let cancelled = false;
    void hasSiteAccess(page.url).then((granted) => {
      if (cancelled) return;
      if (granted) void activate(true, true);
      else setPermissionDenied(true);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page.url, session.user.id]);

  const summarize = async (force: boolean, style = sumStyle, selectedText?: string) => {
    if (!item) return;
    startedSummaryRef.current = true;
    setSumStyle(style);
    setTab('summary');
    if (selectedText) {
      setTab('chat');
      setAsk({
        id: Date.now(),
        text: t('Explain this part simply:\n\n“{text}”', { text: quoteFor(selectedText) }),
      });
      return;
    }
    const kept = force ? undefined : recallSummary(style);
    if (kept) {
      setSummary({ text: kept, busy: false, stage: '', error: null });
      return;
    }
    setSummary({ text: '', busy: true, stage: t('Reading the page…'), error: null });
    try {
      await streamWebpageSummary(
        { contentId: item.id, type: style, force },
        {
          onDelta: (d) => setSummary((s) => ({ ...s, text: s.text + d })),
          onStage: (m) => setSummary((s) => ({ ...s, stage: m })),
        },
      );
      setSummary((s) => ({ ...s, busy: false }));
    } catch (cause) {
      setSummary((s) => ({ ...s, busy: false, error: cause }));
    }
  };

  useEffect(() => {
    const sameOrigin = (url?: string) => {
      try {
        return Boolean(url) && new URL(url!).origin === new URL(pageUrl).origin;
      } catch {
        return false;
      }
    };
    return subscribeWebpageEvents(pageUrl, {
      onSelectionAction: (msg) => {
        if (msg.actionId && processedActions.current.has(msg.actionId)) return;
        if (msg.actionId) processedActions.current.add(msg.actionId);
        const text = msg.selectedText ?? '';
        if (!text || !item) return;
        if (msg.action === 'summary') {
          void summarize(false, sumStyle, text);
        } else if (msg.action === 'note') {
          setTab('notes');
          setNoteDraft({ id: Date.now(), quote: text, at: null });
        } else if (msg.action === 'chat') {
          setTab('chat');
          setAsk({
            id: Date.now(),
            text: t('About this part: “{text}”\n\nWhat does it mean, and why does it matter here?', {
              text: quoteFor(text),
            }),
          });
        } else if (msg.action === 'highlight' && msg.color) {
          void createHighlight(item.id, text, (msg.anchorData as Record<string, string>) ?? {}, msg.color)
            .then((h) => {
              const next = [h, ...highlights.filter((x) => x.id !== h.id)];
              setHighlights(next);
              if (tabIdRef.current !== undefined) {
                void restorePageHighlights(next, tabIdRef.current);
              }
              toast(t('Highlighted.'));
            })
            .catch((cause) => toast(errorMessage(cause, t('Could not save the highlight'))));
        }
      },
      onActivated: (url) => {
        if (sameOrigin(url)) void activate(true, true);
      },
      onPermissionDenied: (url) => {
        if (sameOrigin(url)) setPermissionDenied(true);
      },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageUrl, item, highlights, sumStyle]);

  const onHighlightsChange = useCallback((next: Highlight[]) => {
    setHighlights(next);
    if (tabIdRef.current !== undefined) {
      void restorePageHighlights(next, tabIdRef.current);
    }
  }, []);

  return (
    <div className="ext-sidepanel">
      <div className="ext-source">
        <WebMark size={18} />
        <h1 className="ext-source-title" title={title} dir="auto">
          {title || page.url}
        </h1>
        <button
          type="button"
          className="icon-btn sm"
          disabled={busy}
          onClick={() => void activate(true, false)}
          title={t('Refresh')}
          aria-label={t('Refresh')}
        >
          <IconRefresh size={14} />
        </button>
        <div className="ext-topbar-actions">
          <button
            type="button"
            className="btn sm ext-top-btn"
            onClick={() => openWebPath('/pdf')}
            title={t('Upload a PDF on noetixhub.com')}
            aria-label={t('Upload PDF')}
          >
            <IconUpload size={15} />
            <span>{t('Upload PDF')}</span>
          </button>
          <button
            type="button"
            className="btn sm ext-top-btn"
            disabled={!item}
            onClick={() => setExporting(true)}
            title={t('Export')}
            aria-label={t('Export')}
          >
            <IconDownload size={15} />
            <span>{t('Export')}</span>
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
      </div>

      {permissionDenied ? (
        <main className="ext-empty-state">
          <span className="study-icon">
            <IconGlobe size={26} />
          </span>
          <h2>{t('Allow Noetix on this site')}</h2>
          <p>{t('Click below to let Noetix read this page, highlight passages, and generate study tools.')}</p>
          <button type="button" className="btn primary" onClick={() => void activate(true, false)} disabled={busy}>
            {busy ? <Stage text={t('Reading the page…')} /> : t('Read this page')}
          </button>
        </main>
      ) : textCaptureFailed ? (
        <main className="ext-empty-state">
          <span className="study-icon">
            <IconGlobe size={26} />
          </span>
          <h2>{t('Could not read this page')}</h2>
          <p>{t('This page did not expose readable text. If it is a PDF, open it in the Noetix PDF Reader.')}</p>
          <button type="button" className="btn primary" onClick={() => void openReaderHome()}>
            <IconUpload size={16} />
            {t('Open PDF Reader')}
          </button>
        </main>
      ) : (
        <StudyPanel
          embedded
          item={item}
          tab={tab}
          onTab={setTab}
          sourceWord="webpage"
          notes={notes}
          onNotes={setNotes}
          onDraftAbout={async (text) => (item ? (await draftPassageNote(item.id, text)).body : '')}
          ask={ask}
          onMakeSlides={() => {
            setTab('slides');
            setSlidesTrigger((n) => n + 1);
          }}
          slidesMakeTrigger={slidesTrigger}
          noteDraft={noteDraft}
          highlights={highlights}
          onHighlights={onHighlightsChange}
          onAskAbout={(text) => {
            setTab('chat');
            setAsk({
              id: Date.now(),
              text: t('About this part: “{text}”\n\nWhat does it mean, and why does it matter here?', { text: quoteFor(text) }),
            });
          }}
          onNoteAbout={(text) => {
            setTab('notes');
            setNoteDraft({ id: Date.now(), quote: text, at: null });
          }}
          summary={summary}
          summaryTools={
            !summary.busy && (
              <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
                <div className="chips tight">
                  {(['quick', 'detailed'] as const).map((k) => (
                    <button key={k} type="button" className={`chip sm${sumStyle === k ? ' on' : ''}`} onClick={() => void summarize(false, k)}>
                      {k === 'quick' ? t('Quick') : t('Detailed')}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  className="icon-btn sm"
                  aria-label={t('Write the summary again')}
                  title={t('Write it again')}
                  onClick={() => void summarize(true)}
                >
                  <IconRefresh size={15} />
                </button>
              </div>
            )
          }
          summaryEmpty={
            error ? (
              <div style={{ padding: 12 }}>
                <ErrorNote error={error} />
              </div>
            ) : !item ? (
              <Skeleton shape="text" count={4} />
            ) : (
              <SummaryStart
                title={t('Summarize this page')}
                text={t('The main points, structured cleanly so you can review and test yourself.')}
                styles={[
                  { id: 'quick', label: t('Quick'), hint: t('The main ideas in brief') },
                  { id: 'detailed', label: t('Detailed'), hint: t('Section by section with key details') },
                ]}
                initial={sumStyle}
                chars={itemChars(item)}
                onStart={(style) => void summarize(false, style)}
              />
            )
          }
        />
      )}

      <footer className="ext-foot">
        <CreditMeter collapsed onOpenAccount={() => setSettingsOpen(true)} />
      </footer>

      {exporting && item && (
        <ExportDialog
          item={item}
          title={title}
          summary={summary.text}
          notes={notes}
          highlights={highlights}
          onClose={() => setExporting(false)}
        />
      )}

      <AccountSettings open={settingsOpen} onClose={() => setSettingsOpen(false)} session={session} />
    </div>
  );
}
