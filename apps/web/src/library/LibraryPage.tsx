import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { LayoutGrid, Rows3, Search, X } from 'lucide-react';
import { ItemDetailView } from './ItemDetailView';
import { listLibrary } from './library.api';
import type { LibraryItemSummary, SourceType } from './library.types';
import { IndexRow, LeadCard, ShelfCard, groupByRecency } from './LibraryShelf';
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

function readStoredView(): ShelfView {
  try {
    return localStorage.getItem(VIEW_KEY) === 'index' ? 'index' : 'covers';
  } catch {
    return 'covers';
  }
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
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [items, setItems] = useState<LibraryItemSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [view, setView] = useState<ShelfView>(readStoredView);
  const searchRef = useRef<HTMLInputElement>(null);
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
  }, [session.access_token, filter, debouncedQuery]);

  useEffect(() => {
    void loadPage(0, false);
  }, [loadPage]);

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

  const handleDeleted = useCallback((contentId: string) => {
    setItems((prev) => prev.filter((item) => item.id !== contentId));
    setTotal((count) => Math.max(0, count - 1));
    onSelect(null);
  }, [onSelect]);

  const handleCountsChanged = useCallback(
    (
      contentId: string,
      patch: Partial<Pick<LibraryItemSummary, 'notes_count' | 'highlights_count' | 'conversations_count'>>,
    ) => {
      setItems((prev) => prev.map((item) => (item.id === contentId ? { ...item, ...patch } : item)));
    },
    [],
  );

  const narrowed = Boolean(debouncedQuery) || filter !== 'all';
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

  const emptyState = !error && (
    <div className="lib-empty">
      <h2>{narrowed ? 'Nothing matches' : 'Your shelf is empty'}</h2>
      <p>
        {narrowed
          ? 'No saved item fits this search and source type.'
          : 'Summarize a video, article or PDF with the Noetix extension and it will be filed here.'}
      </p>
      {narrowed && (
        <button
          type="button"
          className="button button-light"
          onClick={() => {
            setSearchInput('');
            setDebouncedQuery('');
            setFilter('all');
          }}
        >
          Show everything
        </button>
      )}
    </div>
  );

  if (selected) {
    return (
      <main className="lib-page is-reading">
        <div className="lib-reading">
          <aside className="lib-rail" aria-label="Saved items">
            <div className="lib-rail-head">
              <button type="button" className="lib-rail-home" onClick={() => onSelect(null)}>
                <LayoutGrid size={15} />
                <span>All of your library</span>
              </button>
              {searchBox}
              {filterBar}
            </div>
            <div className="lib-rail-list">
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

          <section className="lib-stage" aria-label="Item workspace">
            <ItemDetailView
              token={session.access_token}
              userInitial={(session.user?.email?.[0] || 'N').toUpperCase()}
              userAvatarUrl={session.user?.user_metadata?.avatar_url as string | undefined}
              sourceType={selected.sourceType}
              sourceId={selected.sourceId}
              onBack={() => onSelect(null)}
              onDeleted={handleDeleted}
              onCountsChanged={handleCountsChanged}
            />
          </section>
        </div>
      </main>
    );
  }

  return (
    <main className="lib-page">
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
          </div>
          {searchBox}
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
    </main>
  );
}
