import { EXTENSION_LIVE } from '../lib/supabase';
import { formatDate, formatNumber, t } from '../i18n';
import { useEffect, useState } from 'react';
import { IconGlobe, IconPlus, IconSearch, IconTrash } from '../components/icons';
import { ErrorNote, Modal, Skeleton } from '../components/ui';
import { deleteItem, listDecks, listLibrary, type LibraryItem, type SourceType } from '../lib/api';
import { Link, useRouter } from '../lib/router';

type Filter = SourceType | 'all' | 'slides';
const FILTERS: { id: Filter; name: string }[] = [
  { id: 'all', name: t('All') }, { id: 'youtube', name: t('Videos') }, { id: 'pdf', name: t('PDFs') }, ...(EXTENSION_LIVE ? [{ id: 'webpage' as const, name: t('Web pages') }] : []), { id: 'slides', name: t('Slides') },
];
const KIND: Record<SourceType, string> = { youtube: t('Video'), pdf: 'PDF', webpage: t('Web page') };
const PAGE = 24;

function when(iso: string): string {
  const d = new Date(iso);
  const days = Math.floor((Date.now() - d.getTime()) / 86_400_000);
  if (days <= 0) return t('today');
  if (days === 1) return t('yesterday');
  if (days < 7) return t('{n} days ago', { n: days });
  return formatDate(d, { month: 'short', day: 'numeric' });
}

function hostOf(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
}

export function LibraryPage() {
  const { navigate } = useRouter();
  const [filter, setFilter] = useState<Filter>('all');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<LibraryItem[]>([]);
  const [total, setTotal] = useState(0);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [removing, setRemoving] = useState<LibraryItem | null>(null);

  // Search waits for a pause in typing.
  useEffect(() => {
    const t = window.setTimeout(() => setQuery(q), 300);
    return () => window.clearTimeout(t);
  }, [q]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    listLibrary({ sourceType: filter === 'slides' ? 'all' : filter, hasSlides: filter === 'slides', q: query, limit: PAGE })
      .then((r) => { if (alive) { setItems(r.items); setTotal(r.total); setMore(r.has_more); } })
      .catch((e) => { if (alive) setError(e); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [filter, query]);

  const loadMore = async () => {
    setLoading(true);
    try {
      const r = await listLibrary({ sourceType: filter === 'slides' ? 'all' : filter, hasSlides: filter === 'slides', q: query, limit: PAGE, offset: items.length });
      setItems((list) => [...list, ...r.items]);
      setMore(r.has_more);
    } catch (e) {
      setError(e);
    } finally {
      setLoading(false);
    }
  };

  const open = (it: LibraryItem) => {
    // Under the Slides tab a card opens its newest deck.
    if (filter === 'slides') {
      void listDecks(it.id).then((decks) => navigate(decks[0] ? `/slides/${decks[0].id}` : `/slides?content=${it.id}`)).catch(setError);
      return;
    }
    if (it.source_type === 'youtube') navigate(`/youtube/${it.source_id}`);
    else if (it.source_type === 'pdf') navigate(`/pdf/${it.source_id}`);
    // Pasted text has no page to open; its slides are its main use.
    else if (it.url.startsWith('https://noetixhub.com/text/')) navigate(`/slides?content=${it.id}`);
    else window.open(it.url, '_blank', 'noopener');
  };

  const confirmDelete = async () => {
    if (!removing) return;
    const target = removing;
    setRemoving(null);
    try {
      await deleteItem(target.id);
      setItems((list) => list.filter((i) => i.id !== target.id));
      setTotal((n) => Math.max(0, n - 1));
    } catch (e) {
      setError(e);
    }
  };

  return (
    <main className="main glow-tr">
      <div className="page">
        <div className="row" style={{ alignItems: 'flex-end', gap: 20 }}>
          <div className="grow" style={{ flex: '1 1 380px', gap: 10 }}>
            <h1 className="page-title">{t("Your library")}<span className="dot">.</span></h1>
            <p className="page-lede">{EXTENSION_LIVE ? t('Everything you studied, from the web app and the extension.') : t('Everything you studied, in one place.')}{total ? ` ${total === 1 ? t('1 item.') : t('{n} items.', { n: formatNumber(total) })}` : ''}</p>
          </div>
          <Link to="/" className="btn primary lg"><IconPlus size={16} />{t("Add something")}</Link>
        </div>

        <div className="row">
          <label className="input" style={{ flex: '1 1 280px', display: 'flex', alignItems: 'center', gap: 10, background: 'var(--surface)' }}>
            <IconSearch size={17} style={{ color: 'var(--muted-2)' }} />
            <input aria-label={t("Search your library")} placeholder={t("Search titles…")} value={q} onChange={(e) => setQ(e.target.value)} style={{ flex: 1, border: 0, outline: 0, background: 'transparent' }} />
          </label>
          <div className="chips tight" role="tablist" aria-label={t("Filter")}>
            {FILTERS.map((f) => (
              <button key={f.id} role="tab" aria-selected={filter === f.id} className={`chip${filter === f.id ? ' solid' : ''}`} onClick={() => setFilter(f.id)}>{f.name}</button>
            ))}
          </div>
        </div>

        <ErrorNote error={error} />

        {!loading && items.length === 0 && !error ? (
          <div className="card empty" style={{ padding: 48 }}>
            <h3>{query ? t('Nothing matches that search') : t('Nothing here yet')}</h3>
            <p>{query ? t('Try other words, or clear the filter.') : t('Paste a YouTube link or open a PDF, and it lands here with its summary, notes and slides.')}</p>
            {!query && <Link to="/" className="btn primary">{t("Start studying")}</Link>}
          </div>
        ) : (
          <div className="lib-grid">
            {items.map((it) => (
              <article key={it.id} className="lib-card">
                <button className="lib-open" onClick={() => open(it)} aria-label={t('Open {title}', { title: it.title })}>
                  <span className={`lib-thumb ${it.source_type}`}>
                    {it.source_type === 'youtube' ? (
                      <img src={`https://i.ytimg.com/vi/${encodeURIComponent(it.source_id)}/mqdefault.jpg`} alt="" loading="lazy" />
                    ) : it.source_type === 'pdf' ? (
                      <span className="lib-page"><span className="pdf-tag">{t("PDF")}</span></span>
                    ) : (
                      <IconGlobe size={40} style={{ color: 'var(--web)' }} />
                    )}
                    <span className="lib-kind">{KIND[it.source_type]}</span>
                  </span>
                  <span className="lib-body">
                    <span className="lib-title">{it.title}</span>
                    <span className="lib-meta">{it.source_type === 'webpage' ? `${hostOf(it.url)} · ` : ''}{when(it.updated_at)}</span>
                    <span className="chips tight">
                      {it.has_summary && <span className="tag">{t("Summary")}</span>}
                      {it.notes_count > 0 && <span className="tag">{it.notes_count === 1 ? t('1 note') : t('{n} notes', { n: it.notes_count })}</span>}
                      {it.highlights_count > 0 && <span className="tag">{it.highlights_count === 1 ? t('1 highlight') : t('{n} highlights', { n: it.highlights_count })}</span>}
                      {(it.decks_count ?? 0) > 0 && <span className="tag">{it.decks_count === 1 ? t('1 slide deck') : t('{n} slide decks', { n: it.decks_count ?? 0 })}</span>}
                    </span>
                  </span>
                </button>
                <button className="icon-btn sm lib-del" aria-label={t('Delete {title}', { title: it.title })} title={t("Delete")} onClick={() => setRemoving(it)}><IconTrash size={15} /></button>
              </article>
            ))}
            {loading && items.length === 0 && Array.from({ length: 6 }, (_, i) => <div key={i} className="skeleton" style={{ height: 250, borderRadius: 18 }} />)}
          </div>
        )}
        {loading && items.length > 0 && <Skeleton shape="rows" count={2} />}
        {more && !loading && <button className="btn" style={{ alignSelf: 'center' }} onClick={() => void loadMore()}>{t("Show more")}</button>}
        {EXTENSION_LIVE && <p style={{ margin: 0, fontSize: 13, color: 'var(--muted-2)' }}>{t('Web pages open in the extension; videos and PDFs open right here.')}</p>}
      </div>
      {removing && (
        <Modal title={t("Delete from your library?")} onClose={() => setRemoving(null)}>
          <p style={{ margin: 0, color: 'var(--muted)' }}>{t('“{title}” and its summary, notes, highlights, chats and slides will be deleted. This can’t be undone.', { title: removing.title })}</p>
          <div className="row">
            <button className="btn" onClick={() => setRemoving(null)}>{t("Keep it")}</button>
            <button className="btn danger" onClick={() => void confirmDelete()}>{t("Delete")}</button>
          </div>
        </Modal>
      )}
    </main>
  );
}
