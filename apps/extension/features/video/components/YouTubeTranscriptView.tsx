import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { formatSeconds, type Highlight, type Segment } from '../../../shared/api/api';
import { t } from '../../../shared/i18n';
import { PAINT, SelectionMenu, type HighlightColor } from '../../../shared/ui/SelectionMenu';
import { IconX } from '../../../shared/ui/icons';
import { ErrorNote, Skeleton } from '../../../shared/ui/ui';
import { readCurrentVideoTime, seekVideo } from '../services/youtube-player.client';

type Sel = { text: string; x: number; y: number; bottom: number; start: number; end: number };

function markLine(
  text: string,
  start: number,
  end: number,
  highlights: Highlight[],
  spanning: Set<string>,
): ReactNode {
  for (const h of highlights) {
    const exact = h.selected_text.trim();
    if (!spanning.has(h.id)) {
      const i = exact ? text.indexOf(exact) : -1;
      if (i >= 0) {
        return (
          <>
            {text.slice(0, i)}
            <mark style={{ background: PAINT[h.color] ?? PAINT.yellow }}>{exact}</mark>
            {text.slice(i + exact.length)}
          </>
        );
      }
      continue;
    }
    const hs = Number(h.anchor_data?.start_seconds);
    const he = Number(h.anchor_data?.end_seconds);
    if (Number.isFinite(hs) && Number.isFinite(he) && start >= hs && start < he && end > hs) {
      return <mark style={{ background: PAINT[h.color] ?? PAINT.yellow }}>{text}</mark>;
    }
  }
  return text;
}

/**
 * Searchable, clickable transcript drawer for the active YouTube video,
 * styled like the web app's `YouTubePage` transcript pane and wired to `<SelectionMenu>`.
 */
export function YouTubeTranscriptView({
  segments,
  loading,
  error,
  highlights,
  onClose,
  onAction,
}: {
  segments: Segment[];
  loading: boolean;
  error: unknown;
  highlights: Highlight[];
  onClose: () => void;
  onAction: (
    kind: 'ask' | 'explain' | 'note' | 'highlight',
    sel: { text: string; start: number; end: number },
    color?: HighlightColor,
  ) => void;
}) {
  const [query, setQuery] = useState('');
  const [follow, setFollow] = useState(true);
  const [playerTime, setPlayerTime] = useState(0);
  const [sel, setSel] = useState<Sel | null>(null);
  const txBody = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!follow || !segments.length) return;
    let live = true;
    const poll = () => {
      void readCurrentVideoTime().then((time) => {
        if (live && time !== null) setPlayerTime(time);
      });
    };
    poll();
    const id = window.setInterval(poll, 1200);
    return () => {
      live = false;
      window.clearInterval(id);
    };
  }, [follow, segments.length]);

  const activeIndex = useMemo(() => {
    let idx = -1;
    for (let i = 0; i < segments.length; i += 1) {
      if (segments[i]!.start_seconds <= playerTime + 0.25) idx = i;
      else break;
    }
    return idx;
  }, [segments, playerTime]);

  const spanning = useMemo(
    () =>
      new Set(
        highlights
          .filter((h) => {
            const exact = h.selected_text.trim();
            return exact && !segments.some((seg) => seg.text.includes(exact));
          })
          .map((h) => h.id),
      ),
    [highlights, segments],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return segments.map((s, i) => ({ s, i })).filter(({ s }) => !q || s.text.toLowerCase().includes(q));
  }, [segments, query]);

  useEffect(() => {
    if (!follow || query || activeIndex < 0 || sel) return;
    const el = txBody.current?.querySelector<HTMLElement>(`[data-i="${activeIndex}"]`);
    if (el && txBody.current) {
      txBody.current.scrollTo({ top: el.offsetTop - txBody.current.clientHeight / 3, behavior: 'smooth' });
    }
  }, [activeIndex, follow, query, sel]);

  useEffect(() => {
    const lineOf = (node: Node | null) =>
      (node instanceof Element ? node : node?.parentElement)?.closest<HTMLElement>('[data-i]') ?? null;
    const onUp = () => {
      const s = window.getSelection();
      const text = s?.toString().replace(/\s+/g, ' ').trim() ?? '';
      if (!s || !text || !txBody.current?.contains(s.anchorNode)) {
        setSel(null);
        return;
      }
      const a = lineOf(s.anchorNode);
      const b = lineOf(s.focusNode);
      const ia = Number(a?.dataset.i ?? 0);
      const ib = Number(b?.dataset.i ?? ia);
      const first = Math.min(ia, ib);
      const last = Math.max(ia, ib);
      const start = segments[first]?.start_seconds ?? 0;
      const end = segments[last + 1]?.start_seconds ?? (segments[last]?.start_seconds ?? start) + 10;
      const r = s.getRangeAt(0).getBoundingClientRect();
      setSel({ text, x: r.left + r.width / 2, y: r.top, bottom: r.bottom, start, end });
    };
    document.addEventListener('mouseup', onUp);
    document.addEventListener('keyup', onUp);
    return () => {
      document.removeEventListener('mouseup', onUp);
      document.removeEventListener('keyup', onUp);
    };
  }, [segments]);

  const act = (kind: 'ask' | 'explain' | 'note' | 'highlight', color?: HighlightColor) => {
    if (!sel) return;
    const picked = { text: sel.text, start: sel.start, end: sel.end };
    setSel(null);
    window.getSelection()?.removeAllRanges();
    onAction(kind, picked, color);
  };

  return (
    <section className="ext-transcript-drawer" aria-label={t('Transcript')}>
      <div className="panel-head">
        <b>{t('Transcript')}</b>
        <div className="end">
          <label className="sr-only" htmlFor="ext-tx-q">
            {t('Search the transcript')}
          </label>
          <input
            id="ext-tx-q"
            className="tx-search"
            placeholder={t('Search…')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <button type="button" className={`chip sm${follow ? ' on' : ''}`} onClick={() => setFollow((v) => !v)} aria-pressed={follow}>
            {t('Follow')}
          </button>
          <button type="button" className="icon-btn sm" onClick={onClose} aria-label={t('Close')}>
            <IconX size={14} />
          </button>
        </div>
      </div>
      <div className="tx-body" ref={txBody}>
        {loading && <Skeleton shape="rows" count={5} label={t('Loading the transcript…')} />}
        {!loading && Boolean(error) && <ErrorNote error={error} />}
        {!loading && !error && filtered.length === 0 && (
          <div className="empty" style={{ padding: 16 }}>
            <p>{query ? t('Nothing matches that search.') : t('This video has no transcript.')}</p>
          </div>
        )}
        {filtered.map(({ s, i }) => (
          <div key={i} data-i={i} className={`tx-line${i === activeIndex ? ' now' : ''}`}>
            <button
              type="button"
              className="tx-time"
              onClick={() => void seekVideo(s.start_seconds).catch(() => undefined)}
              title={t('Play from here')}
            >
              {formatSeconds(s.start_seconds)}
            </button>
            <span className="tx-text">
              {markLine(s.text, s.start_seconds, segments[i + 1]?.start_seconds ?? s.start_seconds + 10, highlights, spanning)}
            </span>
          </div>
        ))}
      </div>
      {sel && (
        <SelectionMenu
          x={sel.x}
          y={sel.y}
          bottom={sel.bottom}
          label={t('At {time}', { time: formatSeconds(sel.start) })}
          onAsk={() => act('ask')}
          onExplain={() => act('explain')}
          onNote={() => act('note')}
          onHighlight={(c) => act('highlight', c)}
        />
      )}
    </section>
  );
}
