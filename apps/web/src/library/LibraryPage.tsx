import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ChangeEvent, type DragEvent, type PointerEvent as ReactPointerEvent } from 'react';
import type { Session } from '@supabase/supabase-js';
import { FileUp, LayoutGrid, Loader2, PanelLeftClose, Presentation, Rows3, Search, X } from 'lucide-react';
import { isBillingError } from '../billing/billing-errors';
import { QuotaAlert, UpgradeModal } from '../billing/QuotaAlert';
import { ItemDetailView } from './ItemDetailView';
import { getBillingEntitlements, getLibraryItem, listLibrary, savePdf, syncPdfToCloud, type BillingEntitlementQuota } from './library.api';
import type { LibraryItemSummary, SourceType } from './library.types';
import { IndexRow, LeadCard, ShelfCard, groupByRecency } from './LibraryShelf';
import { saveWebPdf } from './pdf/web-pdf.store';
import './library.css';

type FilterType = 'all' | SourceType;
type ShelfView = 'covers' | 'index';

const FILTERS: { value: FilterType; label: string }[] = [
  { value: 'all', label: 'Everything' },
  { value: 'youtube', label: 'Videos' },
  { value: 'webpage', label: 'Articles' },
  { value: 'pdf', label: 'PDFs' },
];

const VIEW_KEY = 'noetix.library.view';
const RAIL_OPEN_KEY = 'noetix.library.railOpen';
const RAIL_WIDTH_KEY = 'noetix.library.railWidth';
const DEFAULT_RAIL_WIDTH = 300;
const MIN_RAIL_WIDTH = 220;
const MAX_RAIL_WIDTH = 480;

function readStoredView(): ShelfView {
  try {
    return localStorage.getItem(VIEW_KEY) === 'index' ? 'index' : 'covers';
  } catch {
    return 'covers';
  }
}

function readStoredRailOpen(): boolean {
  try {
    return localStorage.getItem(RAIL_OPEN_KEY) !== 'false';
  } catch {
    return true;
  }
}

function readStoredRailWidth(): number {
  try {
    const parsed = Number(localStorage.getItem(RAIL_WIDTH_KEY));
    if (Number.isFinite(parsed) && parsed >= MIN_RAIL_WIDTH && parsed <= MAX_RAIL_WIDTH) return parsed;
  } catch { /* ignore */ }
  return DEFAULT_RAIL_WIDTH;
}

export function LibraryPage({
  session,
  selected,
  onSelect,
}: {
  session: Session;
  selected: { sourceType: SourceType; sourceId: string } | null;
  onSelect: (item: { sourceType: SourceType; sourceId: string } | null) => void;
}) {
  const [filter, setFilter] = useState<FilterType>('all');
  const [hasSlides, setHasSlides] = useState(false);
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [items, setItems] = useState<LibraryItemSummary[]>([]);
  const [railOpen, setRailOpen] = useState<boolean>(readStoredRailOpen);
  const [railWidth, setRailWidth] = useState<number>(readStoredRailWidth);
  const [resizingRail, setResizingRail] = useState(false);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [view, setView] = useState<ShelfView>(readStoredView);
  const [uploadStage, setUploadStage] = useState('');
  const [uploadError, setUploadError] = useState('');
  const [billingError, setBillingError] = useState<unknown>(null);
  const [draggingPdf, setDraggingPdf] = useState(false);
  const [usageQuotas, setUsageQuotas] = useState<BillingEntitlementQuota[]>([]);
  const [usageTick, setUsageTick] = useState(0);
  const searchRef = useRef<HTMLInputElement>(null);
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const dragDepthRef = useRef(0);
  const shelfScrollRef = useRef(0);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(searchInput.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const loadPage = useCallback(async (offset: number, append: boolean) => {
    if (append) setLoadingMore(true);
    else setLoading(true);
    setError('');
    try {
      const response = await listLibrary(session.access_token, {
        sourceType: filter,
        q: debouncedQuery,
        hasSlides,
        limit: 30,
        offset,
      });
      setItems((prev) => (append ? [...prev, ...response.items] : response.items));
      setTotal(response.total);
      setHasMore(response.has_more);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load your library.');
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }, [session.access_token, filter, debouncedQuery, hasSlides]);

  useEffect(() => {
    void loadPage(0, false);
  }, [loadPage]);

  useEffect(() => {
    let active = true;
    void getBillingEntitlements(session.access_token)
      .then((res) => {
        if (active && Array.isArray(res.quotas)) setUsageQuotas(res.quotas);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [session.access_token, usageTick]);

  const bumpUsage = useCallback(() => setUsageTick((value) => value + 1), []);

  async function handlePdfFiles(fileList: FileList | File[]) {
    const file = Array.from(fileList)[0];
    if (!file || uploadStage) return;
    setUploadError('');
    setBillingError(null);
    setUploadStage('Validating PDF…');
    try {
      const savedLocal = await saveWebPdf(file);
      setUploadStage('Reading pages…');
      const { extractWebPdf } = await import('./pdf/web-pdf.extract');
      const extracted = await extractWebPdf(savedLocal.bytes, (done, totalPages) => {
        setUploadStage(`Reading page ${done} of ${totalPages}…`);
      });

      let existing = null;
      try {
        existing = await getLibraryItem(session.access_token, 'pdf', savedLocal.id);
      } catch {
        existing = null;
      }

      let savedDetail = existing;
      if (!savedDetail) {
        setUploadStage('Saving to your library…');
        savedDetail = await savePdf(session.access_token, {
          url: null,
          fileName: savedLocal.fileName,
          title: extracted.title || savedLocal.fileName.replace(/\.pdf$/i, '') || savedLocal.fileName,
          fileSha256: savedLocal.id,
          pages: extracted.pages,
          outline: extracted.outline,
        });
      }

      if (savedDetail.cloud_storage_configured && !savedDetail.has_cloud_file) {
        void syncPdfToCloud(session.access_token, savedLocal.id, savedLocal.bytes.slice(0))
          .then(() => bumpUsage())
          .catch(() => {
            // Free plan or full cloud storage keeps the PDF working locally in IndexedDB.
          });
      }

      bumpUsage();
      await loadPage(0, false);
      onSelect({ sourceType: 'pdf', sourceId: savedLocal.id });
    } catch (cause) {
      if (isBillingError(cause)) {
        setBillingError(cause);
      } else {
        setUploadError(cause instanceof Error ? cause.message : 'Could not open this PDF.');
      }
    } finally {
      setUploadStage('');
    }
  }

  function onFileInputChange(event: ChangeEvent<HTMLInputElement>) {
    if (event.target.files?.length) void handlePdfFiles(event.target.files);
    event.target.value = '';
  }

  function onDragEnter(event: DragEvent) {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    dragDepthRef.current += 1;
    setDraggingPdf(true);
  }

  function onDragOver(event: DragEvent) {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  }

  function onDragLeave(event: DragEvent) {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setDraggingPdf(false);
  }

  function onDrop(event: DragEvent) {
    if (!event.dataTransfer.files?.length) return;
    event.preventDefault();
    dragDepthRef.current = 0;
    setDraggingPdf(false);
    void handlePdfFiles(event.dataTransfer.files);
  }

  // "/" jumps to search, as long as the user is not already typing somewhere.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
      event.preventDefault();
      searchRef.current?.focus();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  // An item opens at its top; closing it puts the shelf back where it was.
  const selectedKey = selected ? `${selected.sourceType}:${selected.sourceId}` : '';
  useLayoutEffect(() => {
    window.scrollTo({ top: selectedKey ? 0 : shelfScrollRef.current, behavior: 'instant' });
  }, [selectedKey]);

  const openItem = (item: LibraryItemSummary) => {
    if (!selected) shelfScrollRef.current = window.scrollY;
    onSelect({ sourceType: item.source_type, sourceId: item.source_id });
  };

  const chooseView = (next: ShelfView) => {
    setView(next);
    try {
      localStorage.setItem(VIEW_KEY, next);
    } catch {
      /* The choice just won't be remembered. */
    }
  };

  const toggleRail = useCallback(() => {
    setRailOpen((open) => {
      const next = !open;
      try {
        localStorage.setItem(RAIL_OPEN_KEY, String(next));
      } catch { /* ignore */ }
      return next;
    });
  }, []);

  const startRailResize = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      event.preventDefault();
      const startX = event.clientX;
      const startWidth = railWidth;
      let latestWidth = startWidth;
      setResizingRail(true);
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';

      const onMove = (moveEvent: PointerEvent) => {
        latestWidth = Math.max(MIN_RAIL_WIDTH, Math.min(MAX_RAIL_WIDTH, Math.round(startWidth + (moveEvent.clientX - startX))));
        setRailWidth(latestWidth);
      };
      const onUp = () => {
        setResizingRail(false);
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        try {
          localStorage.setItem(RAIL_WIDTH_KEY, String(latestWidth));
        } catch { /* ignore */ }
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    },
    [railWidth],
  );

  const handleDeleted = useCallback((contentId: string) => {
    setItems((prev) => prev.filter((item) => item.id !== contentId));
    setTotal((count) => Math.max(0, count - 1));
    onSelect(null);
  }, [onSelect]);

  const handleCountsChanged = useCallback(
    (
      contentId: string,
      patch: Partial<Pick<LibraryItemSummary, 'notes_count' | 'highlights_count' | 'conversations_count' | 'decks_count'>>,
    ) => {
      setItems((prev) => prev.map((item) => (item.id === contentId ? { ...item, ...patch } : item)));
    },
    [],
  );

  const narrowed = Boolean(debouncedQuery) || filter !== 'all' || hasSlides;
  const onlySlides = hasSlides && !debouncedQuery && filter === 'all';
  const showLead = !narrowed && view === 'covers' && items.length > 1;
  const lead = showLead ? items[0]! : null;
  const groups = groupByRecency(lead ? items.slice(1) : items);

  const searchBox = (
    <label className="lib-search">
      <Search size={16} aria-hidden="true" />
      <input
        ref={searchRef}
        type="search"
        aria-label="Search library"
        placeholder="Search by title or link"
        value={searchInput}
        onChange={(e) => setSearchInput(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setSearchInput('');
        }}
      />
      {searchInput ? (
        <button type="button" aria-label="Clear search" onClick={() => setSearchInput('')}>
          <X size={14} />
        </button>
      ) : (
        <kbd aria-hidden="true">/</kbd>
      )}
    </label>
  );

  const filterBar = (
    <div className="lib-filters" role="group" aria-label="Filter by source type">
      {FILTERS.map((f) => (
        <button
          key={f.value}
          type="button"
          aria-pressed={filter === f.value}
          className={`lib-filter ${f.value}${filter === f.value ? ' active' : ''}`}
          onClick={() => setFilter(f.value)}
        >
          {f.label}
        </button>
      ))}
      <button
        type="button"
        aria-pressed={hasSlides}
        className={`lib-toggle${hasSlides ? ' on' : ''}`}
        title="Show only items with slide decks"
        onClick={() => setHasSlides((on) => !on)}
      >
        <Presentation size={13} aria-hidden="true" />
        Has slides
      </button>
    </div>
  );

  const errorBanner = error && (
    <div className="lib-list-error" role="alert">
      <span>{error}</span>
      <button type="button" onClick={() => void loadPage(0, false)}>Retry</button>
    </div>
  );

  const loadMore = hasMore && (
    <button
      type="button"
      className="button button-light lib-load-more"
      disabled={loadingMore}
      onClick={() => void loadPage(items.length, true)}
    >
      {loadingMore ? 'Loading…' : `Show more (${Math.max(0, total - items.length)} left)`}
    </button>
  );

  const summariesQuota = usageQuotas.find((q) => q.key === 'basic_summaries' && !q.unlimited && q.included);
  const highlightsQuota = usageQuotas.find((q) => q.key === 'highlights' && !q.unlimited && q.included);

  const uploadTrigger = (compact = false) => (
    <button
      type="button"
      className={compact ? 'button button-primary lib-upload-rail-btn' : 'button button-primary lib-upload-btn'}
      disabled={Boolean(uploadStage)}
      onClick={() => uploadInputRef.current?.click()}
    >
      {uploadStage ? <Loader2 size={14} className="spin" /> : <FileUp size={15} />}
      <span>{uploadStage || 'Upload PDF'}</span>
    </button>
  );

  const uploadFeedback = (
    <>
      {uploadStage && (
        <div className="lib-upload-progress" role="status">
          <Loader2 size={14} className="spin" />
          <span>{uploadStage}</span>
        </div>
      )}
      {uploadError && (
        <div className="lib-list-error" role="alert">
          <span>{uploadError}</span>
          <button type="button" onClick={() => setUploadError('')}>Dismiss</button>
        </div>
      )}
      <QuotaAlert error={billingError} onDismiss={() => setBillingError(null)} />
    </>
  );

  const emptyState = !error && (
    <div className="lib-empty">
      <h2>{onlySlides ? 'No slide decks yet' : narrowed ? 'Nothing matches' : 'Your shelf is empty'}</h2>
      <p>
        {onlySlides
          ? 'Open a video in the Noetix extension and press Make slides under its summary.'
          : narrowed
          ? 'No saved item fits this search and these filters.'
          : 'Upload a PDF right here, or summarize a video or article with the Noetix extension.'}
      </p>
      {!narrowed && uploadTrigger(false)}
      {narrowed && (
        <button
          type="button"
          className="button button-light"
          onClick={() => {
            setSearchInput('');
            setDebouncedQuery('');
            setFilter('all');
            setHasSlides(false);
          }}
        >
          Show everything
        </button>
      )}
    </div>
  );

  if (selected) {
    return (
      <main
        className="lib-page is-reading"
        onDragEnter={onDragEnter}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
      >
        <input ref={uploadInputRef} type="file" accept="application/pdf,.pdf" hidden onChange={onFileInputChange} />
        <div
          className={`lib-reading${railOpen ? '' : ' is-rail-collapsed'}`}
          style={railOpen ? { ['--rail-width' as string]: `${railWidth}px` } : undefined}
        >
          {railOpen && (
            <>
              <aside className="lib-rail" aria-label="Saved items">
                <div className="lib-rail-head">
                  <div className="lib-rail-top-row">
                    <button type="button" className="lib-rail-home" onClick={() => onSelect(null)}>
                      <LayoutGrid size={15} />
                      <span>All of your library</span>
                    </button>
                    <div className="lib-rail-top-actions">
                      {uploadTrigger(true)}
                      <button
                        type="button"
                        className="lib-rail-close-btn"
                        title="Hide library sidebar"
                        aria-label="Hide library sidebar"
                        onClick={toggleRail}
                      >
                        <PanelLeftClose size={15} />
                      </button>
                    </div>
                  </div>
                  {searchBox}
                  {filterBar}
                </div>
                <div className="lib-rail-list">
                  {uploadFeedback}
                  {errorBanner}
                  {loading ? (
                    <div className="lib-skeleton-rail">
                      {Array.from({ length: 6 }, (_, idx) => <div key={idx} className="lib-skeleton" />)}
                    </div>
                  ) : items.length === 0 ? (
                    emptyState
                  ) : (
                    <>
                      {groupByRecency(items).map((group) => (
                        <section key={group.label}>
                          <h3>{group.label}</h3>
                          {group.items.map((item) => (
                            <IndexRow
                              key={item.id}
                              item={item}
                              active={selected.sourceType === item.source_type && selected.sourceId === item.source_id}
                              onOpen={() => openItem(item)}
                            />
                          ))}
                        </section>
                      ))}
                      {loadMore}
                    </>
                  )}
                </div>
              </aside>
              <div
                className={`lib-resizer${resizingRail ? ' is-dragging' : ''}`}
                role="separator"
                aria-orientation="vertical"
                aria-label="Resize library sidebar"
                title="Drag to resize sidebar (double-click to reset)"
                onPointerDown={startRailResize}
                onDoubleClick={() => {
                  setRailWidth(DEFAULT_RAIL_WIDTH);
                  try {
                    localStorage.setItem(RAIL_WIDTH_KEY, String(DEFAULT_RAIL_WIDTH));
                  } catch { /* ignore */ }
                }}
              />
            </>
          )}

          <section className="lib-stage" aria-label="Item workspace">
            <ItemDetailView
              token={session.access_token}
              userInitial={(session.user?.email?.[0] || 'N').toUpperCase()}
              userAvatarUrl={session.user?.user_metadata?.avatar_url as string | undefined}
              sourceType={selected.sourceType}
              sourceId={selected.sourceId}
              railOpen={railOpen}
              onToggleRail={toggleRail}
              onBack={() => onSelect(null)}
              onDeleted={handleDeleted}
              onCountsChanged={handleCountsChanged}
              onUsageChanged={bumpUsage}
              onSelectPdf={(sha256) => onSelect({ sourceType: 'pdf', sourceId: sha256 })}
            />
          </section>
        </div>
        {draggingPdf && (
          <div className="lib-drop-overlay" aria-hidden="true">
            <div className="lib-drop-card">
              <FileUp size={24} />
              <strong>Drop PDF to open &amp; process in Noetix</strong>
            </div>
          </div>
        )}
        <UpgradeModal error={billingError} onClose={() => setBillingError(null)} />
      </main>
    );
  }

  return (
    <main
      className="lib-page"
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <input ref={uploadInputRef} type="file" accept="application/pdf,.pdf" hidden onChange={onFileInputChange} />
      <div className="wrap">
        <header className="lib-masthead">
          <div>
            <h1>Your <mark>library</mark></h1>
            <p aria-live="polite">
              {loading
                ? 'Opening your shelves…'
                : error && items.length === 0
                  ? 'Your shelves are out of reach for the moment'
                  : narrowed
                  ? `${total} ${total === 1 ? 'match' : 'matches'}`
                  : `${total} ${total === 1 ? 'thing' : 'things'} you wanted to keep`}
            </p>
            {(summariesQuota || highlightsQuota) && (
              <a className="lib-usage-chip" href="/account/billing" title="View your plan allowances">
                {summariesQuota && <span>{summariesQuota.used}/{summariesQuota.limit} summaries</span>}
                {summariesQuota && highlightsQuota && <i aria-hidden="true">·</i>}
                {highlightsQuota && <span>{highlightsQuota.used}/{highlightsQuota.limit} highlights</span>}
              </a>
            )}
          </div>
          <div className="lib-masthead-actions">
            {searchBox}
            {uploadTrigger(false)}
          </div>
        </header>

        <div className="lib-toolbar">
          {filterBar}
          <div className="lib-views" role="group" aria-label="Layout">
            <button type="button" aria-pressed={view === 'covers'} onClick={() => chooseView('covers')}>
              <LayoutGrid size={14} />
              <span>Covers</span>
            </button>
            <button type="button" aria-pressed={view === 'index'} onClick={() => chooseView('index')}>
              <Rows3 size={14} />
              <span>Index</span>
            </button>
          </div>
        </div>

        {uploadFeedback}
        {errorBanner}

        {loading ? (
          <div className="lib-grid lib-skeleton-grid">
            {Array.from({ length: 8 }, (_, idx) => <div key={idx} className="lib-skeleton" />)}
          </div>
        ) : items.length === 0 ? (
          emptyState
        ) : (
          <>
            {lead && <LeadCard item={lead} onOpen={() => openItem(lead)} />}
            {groups.map((group) => (
              <section key={group.label} className="lib-group">
                <h2>{group.label}</h2>
                {view === 'covers' ? (
                  <div className="lib-grid">
                    {group.items.map((item) => <ShelfCard key={item.id} item={item} onOpen={() => openItem(item)} />)}
                  </div>
                ) : (
                  <div className="lib-index">
                    {group.items.map((item) => <IndexRow key={item.id} item={item} onOpen={() => openItem(item)} />)}
                  </div>
                )}
              </section>
            ))}
            {loadMore}
          </>
        )}
      </div>
      {draggingPdf && (
        <div className="lib-drop-overlay" aria-hidden="true">
          <div className="lib-drop-card">
            <FileUp size={24} />
            <strong>Drop PDF to upload &amp; read in Noetix</strong>
          </div>
        </div>
      )}
      <UpgradeModal error={billingError} onClose={() => setBillingError(null)} />
    </main>
  );
}
