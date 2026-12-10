import { useState } from 'react';
import { Play } from 'lucide-react';
import type { LibraryItemSummary, SourceType } from './library.types';

export const SOURCE_NAME: Record<SourceType, string> = {
  youtube: 'Video',
  pdf: 'PDF',
  webpage: 'Article',
};

export function formatRelativeDate(iso: string): string {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return '';
  const diff = Math.max(0, Date.now() - time);
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(time).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function itemOriginLabel(item: LibraryItemSummary): string {
  if (item.source_type === 'youtube') return item.author || 'YouTube';
  if (item.url.startsWith('file:///')) {
    const fileName = decodeURIComponent(item.url.slice('file:///'.length));
    return fileName || 'Local PDF';
  }
  try {
    return new URL(item.url).hostname.replace(/^www\./, '');
  } catch {
    return item.source_type === 'pdf' ? 'PDF' : 'Webpage';
  }
}

export interface ItemGroup {
  label: string;
  items: LibraryItemSummary[];
}

/** Buckets items by when they were last touched. Items arrive newest first, so order is kept. */
export function groupByRecency(items: LibraryItemSummary[]): ItemGroup[] {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const daysBack = (days: number) => {
    const date = new Date(today);
    date.setDate(date.getDate() - days);
    return date.getTime();
  };
  // Deliberately coarse: finer buckets leave rows holding a single card.
  const buckets = [
    { label: 'Past 7 days', from: daysBack(6) },
    { label: 'Past 30 days', from: daysBack(29) },
    { label: 'Earlier', from: Number.NEGATIVE_INFINITY },
  ];
  const groups: ItemGroup[] = buckets.map((bucket) => ({ label: bucket.label, items: [] }));
  for (const item of items) {
    const time = Date.parse(item.updated_at);
    const found = buckets.findIndex((bucket) => time >= bucket.from);
    groups[found === -1 ? groups.length - 1 : found]!.items.push(item);
  }
  return groups.filter((group) => group.items.length > 0);
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

/** What the reader has added to an item, as plain words. */
function ItemMarks({ item }: { item: LibraryItemSummary }) {
  const marks = [
    item.highlights_count > 0 ? plural(item.highlights_count, 'highlight') : '',
    item.notes_count > 0 ? plural(item.notes_count, 'note') : '',
    item.conversations_count > 0 ? plural(item.conversations_count, 'chat') : '',
    (item.decks_count ?? 0) > 0 ? plural(item.decks_count!, 'slide deck') : '',
  ].filter(Boolean);
  if (!item.has_summary && marks.length === 0) return <span className="lib-marks empty">Saved, nothing added yet</span>;
  return (
    <span className="lib-marks">
      {item.has_summary && <em>Summary</em>}
      {marks.map((mark) => <span key={mark}>{mark}</span>)}
    </span>
  );
}

/** Each source is drawn as the thing it is: a video frame, a sheet of paper, or a clipped article. */
function ItemCover({ item }: { item: LibraryItemSummary }) {
  const [imageFailed, setImageFailed] = useState(false);

  if (item.source_type === 'youtube') {
    return (
      <span className="lib-cover video">
        {!imageFailed && (
          <img
            src={`https://i.ytimg.com/vi/${encodeURIComponent(item.source_id)}/hqdefault.jpg`}
            alt=""
            loading="lazy"
            onError={() => setImageFailed(true)}
          />
        )}
        <i aria-hidden="true"><Play size={15} fill="currentColor" /></i>
      </span>
    );
  }

  // The title is printed on the cover; the card's accessible text already carries it.
  return (
    <span className={`lib-cover ${item.source_type === 'pdf' ? 'paper' : 'clipping'}`}>
      <span className="lib-cover-sheet">
        <small dir="ltr">{item.source_type === 'pdf' ? 'PDF' : itemOriginLabel(item)}</small>
        <b dir="auto">{item.title}</b>
      </span>
    </span>
  );
}

export function ShelfCard({ item, onOpen }: { item: LibraryItemSummary; onOpen: () => void }) {
  const isVideo = item.source_type === 'youtube';
  return (
    <button type="button" className={`lib-card ${item.source_type}`} onClick={onOpen}>
      <ItemCover item={item} />
      {isVideo
        ? <strong className="lib-card-title" dir="auto">{item.title}</strong>
        : <span className="lib-sr-only">{item.title}</span>}
      <span className="lib-card-origin">
        <span dir="auto">{itemOriginLabel(item)}</span>
        <time dateTime={item.updated_at}>{formatRelativeDate(item.updated_at)}</time>
      </span>
      <ItemMarks item={item} />
    </button>
  );
}

/** The most recently touched item, given room to be picked straight back up. */
export function LeadCard({ item, onOpen }: { item: LibraryItemSummary; onOpen: () => void }) {
  return (
    <button type="button" className={`lib-lead ${item.source_type}`} onClick={onOpen}>
      <ItemCover item={item} />
      <span className="lib-lead-body">
        <span className="lib-lead-eyebrow">Latest in your library</span>
        <strong dir="auto">{item.title}</strong>
        <span className="lib-card-origin">
          <span dir="auto">{itemOriginLabel(item)}</span>
          <time dateTime={item.updated_at}>{formatRelativeDate(item.updated_at)}</time>
        </span>
        <ItemMarks item={item} />
        <span className="lib-lead-cta">Open {SOURCE_NAME[item.source_type] === 'PDF' ? 'PDF' : SOURCE_NAME[item.source_type].toLowerCase()}</span>
      </span>
    </button>
  );
}

export function IndexRow({
  item,
  active = false,
  onOpen,
}: {
  item: LibraryItemSummary;
  active?: boolean;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      className={`lib-row ${item.source_type}${active ? ' active' : ''}`}
      aria-current={active ? 'true' : undefined}
      onClick={onOpen}
    >
      <span className="lib-row-kind">{SOURCE_NAME[item.source_type]}</span>
      <span className="lib-row-main">
        <strong dir="auto">{item.title}</strong>
        <span dir="auto">{itemOriginLabel(item)}</span>
      </span>
      <ItemMarks item={item} />
      <time dateTime={item.updated_at}>{formatRelativeDate(item.updated_at)}</time>
    </button>
  );
}
