import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ApiError,
  getItem,
  getPreferences,
  readScannedPage,
  savePdf,
  streamPassage,
  streamPdfSummary,
  type Highlight,
  type ItemDetail,
  type Note,
} from '../../../shared/api/api';
import type { SummaryState } from '../../../shared/components/StudyPanel';
import { useSummaryMemory } from '../../../shared/components/useSummaryMemory';
import { t } from '../../../shared/i18n';
import { errorMessage } from '../../../shared/utils/guards';
import { isUploadedPdfUrl, pdfFileName } from '../../../shared/utils/url';
import type { ExtractedPdf } from '../services/pdf-extract';
import { hasPdfAccess, PdfAccessError, requestPdfAccess } from '../services/pdf-access';
import { cachedScans, mergeScans, readScans } from '../services/pdf-ocr';
import { hasEnoughText, MAX_SCANNED_PAGES } from '../utils/pdf-text';

export type PdfAccess = 'checking' | 'needed' | 'file-setting' | 'granted';

export function usePdfStudy(url: string, fallbackTitle: string, signedIn: boolean, initialSummaryType = 'detailed') {
  const [access, setAccess] = useState<PdfAccess>('checking');
  const [reading, setReading] = useState<{ done: number; total: number } | null>(null);
  const [local, setLocal] = useState<ExtractedPdf | null>(null);
  const [item, setItem] = useState<ItemDetail | null>(null);
  const [summary, setSummary] = useState<SummaryState>({ text: '', busy: false, stage: '', error: null });
  const [sumStyle, setSumStyle] = useState<'quick' | 'detailed'>(initialSummaryType === 'quick' ? 'quick' : 'detailed');
  const [notes, setNotes] = useState<Note[]>([]);
  const [highlights, setHighlights] = useState<Highlight[]>([]);
  const [unread, setUnread] = useState<number[]>([]);
  const [scanning, setScanning] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const scanRun = useRef(0);
  const loadingRef = useRef(false);
  const recallSummary = useSummaryMemory(item, sumStyle, summary);

  const isUploaded = isUploadedPdfUrl(url);
  const isFileUrl = url.startsWith('file:');
  const isLocalFile = isFileUrl || isUploaded;
  const viewerUrl = (() => {
    try {
      const u = new URL(url);
      u.hash = '';
      return u.toString();
    } catch {
      return url;
    }
  })();

  const saveExtracted = useCallback(
    (extracted: ExtractedPdf) =>
      savePdf({
        url: isLocalFile ? null : viewerUrl,
        fileName: pdfFileName(url),
        title: extracted.title || fallbackTitle || pdfFileName(url),
        fileSha256: extracted.fileSha256,
        pages: extracted.pages,
        outline: extracted.outline,
      }),
    [isLocalFile, viewerUrl, url, fallbackTitle],
  );

  const applyItem = useCallback((saved: ItemDetail) => {
    setItem(saved);
    if (saved.summary?.text) {
      setSummary((s) => ({ ...s, text: saved.summary!.text }));
      setSumStyle(saved.summary.type === 'quick' ? 'quick' : 'detailed');
    }
    setNotes(saved.notes);
    setHighlights(saved.highlights);
  }, []);

  const load = useCallback(async () => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    setError(null);
    setReading({ done: 0, total: 0 });
    try {
      const { extractPdf } = await import('../services/pdf-extract');
      const extracted = await extractPdf(url, (done, total) => setReading({ done, total }));
      const scans = await cachedScans(extracted.fileSha256);
      const wanted = extracted.scanned.slice(0, MAX_SCANNED_PAGES);
      const pages = mergeScans(extracted.pages, scans);
      const waiting = wanted.filter((n) => scans[n] === undefined);
      setLocal({ ...extracted, pages });
      setReading(null);

      if (!signedIn) {
        setUnread(waiting);
        return;
      }

      const prefs = await getPreferences().catch(() => null);
      if (prefs) setSumStyle(prefs.webpage_summary_type);

      const existing = await getItem('pdf', extracted.fileSha256).catch((e) => {
        if (e instanceof ApiError && e.status === 404) return null;
        throw e;
      });
      const readSome = wanted.length > waiting.length;
      if (!existing && wanted.length && !hasEnoughText(pages)) {
        setUnread(waiting);
        return;
      }
      const saved = existing && !readSome ? existing : await saveExtracted({ ...extracted, pages });
      setUnread(existing && !hasEnoughText(extracted.pages) && !readSome ? [] : waiting);
      applyItem(saved);
    } catch (cause) {
      setReading(null);
      if (cause instanceof PdfAccessError) {
        setAccess(cause.kind === 'file' ? 'file-setting' : 'needed');
      } else {
        setError(cause);
      }
    } finally {
      loadingRef.current = false;
    }
  }, [url, signedIn, saveExtracted, applyItem]);

  useEffect(() => {
    scanRun.current += 1;
    setLocal(null);
    setItem(null);
    setNotes([]);
    setHighlights([]);
    setUnread([]);
    setError(null);
    setSummary({ text: '', busy: false, stage: '', error: null });

    let cancelled = false;
    void (async () => {
      if (isFileUrl && !(await chrome.extension.isAllowedFileSchemeAccess())) {
        if (!cancelled) setAccess('file-setting');
        return;
      }
      const granted = await hasPdfAccess(url).catch(() => false);
      if (cancelled) return;
      setAccess(granted ? 'granted' : 'needed');
      if (granted) void load();
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, signedIn]);

  // Poll while large PDF finishes indexing on server.
  useEffect(() => {
    if (!signedIn || !item || item.index_status !== 'indexing') return;
    const id = window.setInterval(() => {
      void getItem('pdf', item.source_id)
        .then((fresh) => {
          setItem((cur) => (cur && cur.id === fresh.id ? { ...cur, index_status: fresh.index_status } : cur));
        })
        .catch(() => undefined);
    }, 3000);
    return () => window.clearInterval(id);
  }, [signedIn, item]);

  const grantAccess = useCallback(async () => {
    const granted = await requestPdfAccess(url).catch(() => false);
    if (!granted) {
      setError(new Error(t('Access was not granted.')));
      return;
    }
    if (isFileUrl && !(await chrome.extension.isAllowedFileSchemeAccess())) {
      setAccess('file-setting');
      return;
    }
    setAccess('granted');
    void load();
  }, [url, isFileUrl, load]);

  const scanPages = useCallback(async () => {
    if (!local || scanning) return;
    const run = scanRun.current;
    const wanted = local.scanned.slice(0, MAX_SCANNED_PAGES);
    setError(null);
    setScanning({ done: wanted.length - unread.length, total: wanted.length });
    try {
      const { openScanRenderer } = await import('../services/pdf-extract');
      const renderer = await openScanRenderer(url);
      const { scans, error: scanError } = await readScans({
        sha: local.fileSha256,
        numbers: wanted,
        render: renderer.render,
        read: (image) => readScannedPage(image),
        onProgress: (done, total) => {
          if (run === scanRun.current) setScanning({ done, total });
        },
        cancelled: () => run !== scanRun.current,
      }).finally(renderer.close);

      if (run !== scanRun.current) return;
      const read = { ...local, pages: mergeScans(local.pages, scans) };
      setLocal(read);
      if (signedIn && hasEnoughText(read.pages)) {
        applyItem(await saveExtracted(read));
      }
      setUnread(wanted.filter((n) => scans[n] === undefined));
      if (scanError) throw scanError;
      if (!hasEnoughText(read.pages)) setError(new Error(t('No text was found on these pages.')));
    } catch (cause) {
      if (run === scanRun.current) setError(cause);
    } finally {
      if (run === scanRun.current) setScanning(null);
    }
  }, [local, scanning, unread.length, url, signedIn, saveExtracted, applyItem]);

  const summarize = useCallback(
    async (force: boolean, style = sumStyle) => {
      if (!item) return;
      setSumStyle(style);
      const kept = force ? undefined : recallSummary(style);
      if (kept) {
        setSummary({ text: kept, busy: false, stage: '', error: null });
        return;
      }
      setSummary({ text: '', busy: true, stage: t('Reading the PDF…'), error: null });
      try {
        await streamPdfSummary(
          item.id,
          style,
          {
            onDelta: (d) => setSummary((s) => ({ ...s, text: s.text + d })),
            onStage: (m) => setSummary((s) => ({ ...s, stage: m })),
          },
          force,
        );
        setSummary((s) => ({ ...s, busy: false }));
      } catch (cause) {
        setSummary((s) => ({ ...s, busy: false, error: cause }));
      }
    },
    [item, sumStyle, recallSummary],
  );

  const explainPassage = useCallback(
    async (selection: string, onDelta: (d: string) => void) => {
      if (!item) return '';
      return streamPassage(item.id, selection, { onDelta });
    },
    [item],
  );

  return {
    access,
    setAccess,
    reading,
    local,
    item,
    summary,
    sumStyle,
    notes,
    setNotes,
    highlights,
    setHighlights,
    unread,
    scanning,
    error,
    setError,
    viewerUrl,
    isLocalFile,
    isUploaded,
    title: item?.title || local?.title || fallbackTitle || pdfFileName(url),
    load,
    grantAccess,
    scanPages,
    summarize,
    explainPassage,
    errorText: error ? errorMessage(error, t('Could not read this PDF.')) : '',
  };
}
