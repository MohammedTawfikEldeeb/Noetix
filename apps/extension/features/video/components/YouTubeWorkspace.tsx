import type { Session } from '@supabase/supabase-js';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ApiError,
  createHighlight,
  createNote,
  draftVideoNote,
  formatSeconds,
  getItem,
  getPreferences,
  loadTranscript,
  streamVideoSummary,
  type Highlight,
  type ItemDetail,
  type Note,
  type Preferences,
  type Segment,
} from '../../../shared/api/api';
import { StudyPanel, type AskRequest, type NoteDraft, type PanelTab, type SummaryState } from '../../../shared/components/StudyPanel';
import { SummaryStart } from '../../../shared/components/SummaryStart';
import { useSummaryMemory } from '../../../shared/components/useSummaryMemory';
import { t } from '../../../shared/i18n';
import type { HighlightColor } from '../../../shared/ui/SelectionMenu';
import { IconDownload, IconRefresh, IconSettings, IconText, IconUpload, YtMark } from '../../../shared/ui/icons';
import { Skeleton, toast } from '../../../shared/ui/ui';
import { getActiveTabId } from '../../../shared/utils/tabs';
import { displayVideoTitle } from '../../../shared/utils/url';
import { AccountSettings } from '../../auth/components/AccountSettings';
import { readContentCache } from '../../content/cache/content-cache.client';
import { CreditMeter } from '../../credits/components/Credits';
import { itemChars, refreshCredits } from '../../credits/services/credits.store';
import { ExportDialog } from '../../exports/components/ExportDialog';
import { openWebPath } from '../../../shared/utils/web-links';
import { showableVideoSummary, videoResourceKey } from '../cache/video-cache';
import { subscribePendingSources, SLIDES_ACTION } from '../services/panel-actions';
import { VIDEO_HIGHLIGHTS_CHANGED } from '../services/video-highlight.messages';
import { readCurrentVideoTime, seekVideo } from '../services/youtube-player.client';
import { YouTubeTranscriptView } from './YouTubeTranscriptView';

const quoteFor = (text: string) => (text.length > 600 ? `${text.slice(0, 600)}…` : text);

function broadcastHighlightsChanged(videoId: string) {
  void getActiveTabId().then((tabId) => {
    if (tabId !== undefined) {
      void chrome.tabs.sendMessage(tabId, { type: VIDEO_HIGHLIGHTS_CHANGED, videoId }).catch(() => undefined);
    }
  });
}

export function YouTubeWorkspace({
  videoId,
  pageTitle,
  session,
}: {
  videoId: string;
  pageTitle: string;
  session: Session;
}) {
  const [prefs, setPrefs] = useState<Preferences | null>(null);
  const [title, setTitle] = useState(() => displayVideoTitle(pageTitle));
  const [segments, setSegments] = useState<Segment[]>([]);
  const [txLoading, setTxLoading] = useState(true);
  const [txError, setTxError] = useState<unknown>(null);
  const [txOpen, setTxOpen] = useState(false);
  const [item, setItem] = useState<ItemDetail | null>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const [highlights, setHighlights] = useState<Highlight[]>([]);
  const [tab, setTab] = useState<PanelTab>('summary');
  const [summary, setSummary] = useState<SummaryState>({ text: '', busy: false, stage: '', error: null });
  const [ask, setAsk] = useState<AskRequest>(null);
  const [noteDraft, setNoteDraft] = useState<NoteDraft>(null);
  const [slidesTrigger, setSlidesTrigger] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const currentTimeRef = useRef<number>(0);
  const startedSummaryRef = useRef(false);
  const [pickedType, setPickedType] = useState<Preferences['video_summary_type'] | null>(null);
  const shownType = pickedType ?? (item?.summary?.type as Preferences['video_summary_type'] | undefined) ?? prefs?.video_summary_type ?? 'detailed';
  const recallSummary = useSummaryMemory(item, shownType, summary);

  // Keep player timestamp fresh when Notes tab is active so NoteAnchor updates every second.
  useEffect(() => {
    if (tab !== 'notes') return;
    let live = true;
    const update = () => {
      void readCurrentVideoTime().then((sec) => {
        if (live && sec !== null) currentTimeRef.current = sec;
      });
    };
    update();
    const id = window.setInterval(update, 1000);
    return () => {
      live = false;
      window.clearInterval(id);
    };
  }, [tab]);

  // Refresh credits when returning from checkout tabs.
  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === 'visible') void refreshCredits();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  // Load cache instantly, then sync transcript and item detail from backend.
  useEffect(() => {
    const ctrl = new AbortController();
    startedSummaryRef.current = false;
    setPickedType(null);
    setItem(null);
    setNotes([]);
    setHighlights([]);
    setSegments([]);
    setTxLoading(true);
    setTxError(null);
    setSummary({ text: '', busy: false, stage: '', error: null });
    setTitle(displayVideoTitle(pageTitle));

    void (async () => {
      const p = await getPreferences().catch(() => null);
      if (ctrl.signal.aborted) return;
      setPrefs(p);
      if (p && ['summary', 'notes', 'chat'].includes(p.default_tab)) {
        setTab(p.default_tab as PanelTab);
      }

      // Instant local cache hydration.
      const cached = await readContentCache(session.user.id, videoResourceKey(videoId)).catch(() => null);
      if (ctrl.signal.aborted) return;
      if (cached?.artifacts?.value.transcript?.segments.length) {
        setSegments(cached.artifacts.value.transcript.segments);
        setTxLoading(false);
      }
      const cachedSum = showableVideoSummary(cached?.artifacts?.value, {
        summaryType: p?.video_summary_type ?? 'detailed',
        language: p?.language ?? 'auto',
      });
      if (cachedSum?.text && !startedSummaryRef.current) {
        setSummary((s) => (s.text ? s : { ...s, text: cachedSum.text }));
      }
      if (cached?.userData?.value) {
        setNotes(cached.userData.value.notes);
        setHighlights(cached.userData.value.highlights);
      }

      // Backend sync: try getItem first; load transcript if not saved or missing segments.
      try {
        let detail = await getItem('youtube', videoId).catch((e) => {
          if (e instanceof ApiError && e.status === 404) return null;
          throw e;
        });
        if (ctrl.signal.aborted) return;
        if (!detail?.transcript?.segments.length) {
          const tx = await loadTranscript(videoId, ctrl.signal);
          if (ctrl.signal.aborted) return;
          setTitle(displayVideoTitle(tx.title || pageTitle));
          setSegments(tx.segments);
          setTxLoading(false);
          detail = await getItem('youtube', videoId);
        } else {
          setTitle(displayVideoTitle(detail.title || pageTitle));
          setSegments(detail.transcript.segments);
          setTxLoading(false);
        }
        if (ctrl.signal.aborted || !detail) return;
        setItem(detail);
        setNotes(detail.notes);
        setHighlights(detail.highlights);
        if (detail.summary?.text && !startedSummaryRef.current) {
          setSummary((s) => ({ ...s, text: detail!.summary!.text }));
        }
      } catch (cause) {
        if (cause instanceof DOMException && cause.name === 'AbortError') return;
        setTxError(cause);
        setTxLoading(false);
      }
    })();

    return () => ctrl.abort();
  }, [videoId, pageTitle, session.user.id]);

  // Listen to YouTube content-script toolbar actions and overlay highlight changes.
  useEffect(() => {
    const unsubActions = subscribePendingSources((src) => {
      if (src.action === SLIDES_ACTION) {
        setTab('slides');
        setSlidesTrigger((n) => n + 1);
      } else if (src.action === 'Transcript') {
        setTxOpen(true);
      } else if (src.action === 'Summary') {
        setTab('summary');
      } else if (src.action === 'Chat') {
        setTab('chat');
      } else if (src.action === 'Notes') {
        setTab('notes');
        if (src.noteMode === 'manual' && src.body) {
          setNoteDraft({ id: Date.now(), quote: src.body, at: src.timestamp ?? null });
        } else if (src.noteMode === 'ai' && item) {
          const at = Math.floor(src.timestamp ?? currentTimeRef.current);
          void draftVideoNote(item.id, at, src.instruction ?? '')
            .then((d) => createNote(item.id, { body: d.body, start_seconds: at, source_text: d.source_text ?? null }))
            .then((note) => setNotes((n) => [note, ...n]))
            .catch(() => undefined);
        }
      }
    });

    const onMsg = (msg: { type?: string; videoId?: string }) => {
      if (msg?.type === VIDEO_HIGHLIGHTS_CHANGED && msg.videoId === videoId) {
        void getItem('youtube', videoId)
          .then((d) => {
            setHighlights(d.highlights);
            setNotes(d.notes);
          })
          .catch(() => undefined);
      }
    };
    chrome.runtime.onMessage.addListener(onMsg);
    return () => {
      unsubActions();
      chrome.runtime.onMessage.removeListener(onMsg);
    };
  }, [videoId, item]);

  const summarize = async (force: boolean, type = shownType) => {
    if (!item) return;
    startedSummaryRef.current = true;
    setTab('summary');
    setPickedType(type);
    const kept = force ? undefined : recallSummary(type);
    if (kept) {
      setSummary({ text: kept, busy: false, stage: '', error: null });
      return;
    }
    setSummary({ text: '', busy: true, stage: t('Reading the transcript…'), error: null });
    try {
      await streamVideoSummary(
        { videoId, title, type, force },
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

  const handleTxAction = async (
    kind: 'ask' | 'explain' | 'note' | 'highlight',
    sel: { text: string; start: number; end: number },
    color: HighlightColor = 'yellow',
  ) => {
    if (!item) return;
    if (kind === 'ask' || kind === 'explain') {
      setTab('chat');
      const text =
        kind === 'explain'
          ? t('Explain this part simply (at {time}):\n\n“{text}”', { time: formatSeconds(sel.start), text: quoteFor(sel.text) })
          : t('About this part (at {time}): “{text}”\n\nWhat does it mean, and why does it matter here?', {
              time: formatSeconds(sel.start),
              text: quoteFor(sel.text),
            });
      setAsk({ id: Date.now(), text });
    } else if (kind === 'note') {
      setTab('notes');
      setNoteDraft({ id: Date.now(), quote: sel.text, at: sel.start });
    } else {
      try {
        const h = await createHighlight(item.id, sel.text, { start_seconds: String(sel.start), end_seconds: String(sel.end) }, color);
        setHighlights((list) => [h, ...list]);
        broadcastHighlightsChanged(videoId);
        toast(t('Highlighted.'));
      } catch (cause) {
        toast(cause instanceof Error ? cause.message : t('Could not save the highlight'));
      }
    }
  };

  const onHighlightsChange = useCallback(
    (next: Highlight[]) => {
      setHighlights(next);
      broadcastHighlightsChanged(videoId);
    },
    [videoId],
  );

  const types: { id: Preferences['video_summary_type']; label: string }[] = [
    { id: 'quick', label: t('Quick') },
    { id: 'detailed', label: t('Detailed') },
    { id: 'transcript', label: t('By section') },
  ];

  return (
    <div className="ext-sidepanel">
      <div className="ext-source">
        <YtMark size={18} />
        <h1 className="ext-source-title" title={title} dir="auto">
          {title || t('Loading…')}
        </h1>
        <button
          type="button"
          className={`chip sm${txOpen ? ' on' : ''}`}
          onClick={() => setTxOpen((v) => !v)}
          aria-expanded={txOpen}
        >
          <IconText size={13} />
          {t('Transcript')}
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

      {txOpen && (
        <YouTubeTranscriptView
          segments={segments}
          loading={txLoading}
          error={txError}
          highlights={highlights}
          onClose={() => setTxOpen(false)}
          onAction={(k, s, c) => void handleTxAction(k, s, c)}
        />
      )}

      <StudyPanel
        embedded
        item={item}
        tab={tab}
        onTab={setTab}
        sourceWord="video"
        onSeek={(s) => void seekVideo(s).catch((e) => toast(e instanceof Error ? e.message : String(e)))}
        notes={notes}
        onNotes={setNotes}
        noteAnchor={() => currentTimeRef.current}
        onAiNote={async () => {
          if (!item) return;
          const at = Math.floor((await readCurrentVideoTime()) ?? currentTimeRef.current);
          const draft = await draftVideoNote(item.id, at);
          const note = await createNote(item.id, { body: draft.body, start_seconds: at, source_text: draft.source_text ?? null });
          setNotes((n) => [note, ...n]);
        }}
        onDraftAbout={async (text, at) => {
          if (!item) return '';
          const clip = text.length > 1500 ? `${text.slice(0, 1500)}…` : text;
          const r = await draftVideoNote(
            item.id,
            Math.floor(at ?? currentTimeRef.current),
            `Write the note about this exact passage: “${clip}”`,
          );
          return r.body;
        }}
        ask={ask}
        onMakeSlides={() => {
          setTab('slides');
          setSlidesTrigger((n) => n + 1);
        }}
        slidesMakeTrigger={slidesTrigger}
        noteDraft={noteDraft}
        highlights={highlights}
        onHighlights={onHighlightsChange}
        onAskAbout={(text, at) => {
          setTab('chat');
          setAsk({
            id: Date.now(),
            text:
              at !== null
                ? t('About this part (at {time}): “{text}”\n\nWhat does it mean, and why does it matter here?', {
                    time: formatSeconds(at),
                    text: quoteFor(text),
                  })
                : t('About this part: “{text}”\n\nWhat does it mean, and why does it matter here?', { text: quoteFor(text) }),
          });
        }}
        onNoteAbout={(text, at) => {
          setTab('notes');
          setNoteDraft({ id: Date.now(), quote: text, at });
        }}
        summary={summary}
        summaryTools={
          !summary.busy && (
            <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
              <div className="chips tight">
                {types.map((tp) => (
                  <button key={tp.id} type="button" className="chip sm" onClick={() => void summarize(false, tp.id)}>
                    {tp.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                className="icon-btn sm"
                title={t('Write it again')}
                aria-label={t('Write the summary again')}
                onClick={() => void summarize(true)}
              >
                <IconRefresh size={15} />
              </button>
            </div>
          )
        }
        summaryEmpty={
          !item ? (
            txError ? (
              <div className="empty" style={{ padding: '24px 8px' }}>
                <p>{t('This video has no transcript.')}</p>
              </div>
            ) : (
              <Skeleton shape="text" count={4} />
            )
          ) : (
            <SummaryStart
              title={t('Summarize this video')}
              text={t('Key points with timestamps you can click to jump in the video.')}
              styles={[
                { id: 'quick', label: t('Quick'), hint: t('A short overview in a few points') },
                { id: 'detailed', label: t('Detailed'), hint: t('Every key point, with timestamps') },
                { id: 'transcript', label: t('By section'), hint: t('Section by section, in the video’s order') },
              ]}
              initial={prefs?.video_summary_type ?? 'detailed'}
              chars={itemChars(item)}
              onStart={(style) => void summarize(false, style)}
            />
          )
        }
      />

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
          transcript={segments}
          onClose={() => setExporting(false)}
        />
      )}

      <AccountSettings open={settingsOpen} onClose={() => setSettingsOpen(false)} session={session} />
    </div>
  );
}
