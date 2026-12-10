import { formatDate, t } from '../i18n';
import { useEffect, useState } from 'react';
import { listLibrary, type LibraryItem } from '../lib/api';
import { Link, useRouter } from '../lib/router';
import { IconArrowRight, IconHighlight, IconPen, IconSlides, IconSummary } from './icons';

function when(iso: string): string {
  const d = new Date(iso);
  const days = Math.floor((Date.now() - d.getTime()) / 86_400_000);
  if (days <= 0) return t('Today');
  if (days === 1) return t('Yesterday');
  if (days < 7) return t('{n} days ago', { n: days });
  return formatDate(d, { month: 'short', day: 'numeric' });
}

/** The last videos or PDFs you studied, to pick up where you left off. */
export function RecentItems({ kind }: { kind: 'youtube' | 'pdf' }) {
  const { navigate } = useRouter();
  const [items, setItems] = useState<LibraryItem[] | null>(null);
  const [total, setTotal] = useState(0);

  useEffect(() => {
    listLibrary({ sourceType: kind, limit: 6 })
      .then((r) => { setItems(r.items); setTotal(r.total); })
      .catch(() => setItems([]));
  }, [kind]);

  if (items !== null && items.length === 0) return null;
  const noun = kind === 'youtube' ? t('videos') : t('PDFs');

  return (
    <section className="recent" aria-label={kind === 'youtube' ? t('Your recent videos') : t('Your recent PDFs')}>
      <header>
        <h2>{t("Pick up where you left off")}</h2>
        {total > (items?.length ?? 0) && <Link to="/library" className="recent-all">{t('All {n} {things}', { n: total, things: noun })}<IconArrowRight size={14} /></Link>}
      </header>
      <div className="recent-grid">
        {items === null
          ? Array.from({ length: 3 }, (_, i) => <div key={i} className="skeleton" style={{ height: kind === 'youtube' ? 196 : 88, borderRadius: 16 }} />)
          : items.map((it) => (
            <button key={it.id} type="button" className={`recent-card ${kind}`} onClick={() => navigate(`/${kind}/${it.source_id}`)}>
              {kind === 'youtube' ? (
                <span className="recent-thumb">
                  <img src={`https://i.ytimg.com/vi/${encodeURIComponent(it.source_id)}/mqdefault.jpg`} alt="" loading="lazy" />
                  <span className="recent-play" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M7 4v16l13-8z" /></svg></span>
                </span>
              ) : (
                <span className="recent-doc" aria-hidden="true"><span>{t("PDF")}</span></span>
              )}
              <span className="recent-body">
                <span className="recent-title" dir="auto">{it.title}</span>
                <span className="recent-meta">
                  <span>{when(it.updated_at)}</span>
                  {it.has_summary && <span title={t("Summary")}><IconSummary size={13} /></span>}
                  {it.notes_count > 0 && <span title={t("Notes")}><IconPen size={13} />{it.notes_count}</span>}
                  {it.highlights_count > 0 && <span title={t("Highlights")}><IconHighlight size={13} />{it.highlights_count}</span>}
                  {(it.decks_count ?? 0) > 0 && <span title={t("Slides")}><IconSlides size={13} /></span>}
                </span>
              </span>
            </button>
          ))}
      </div>
    </section>
  );
}
