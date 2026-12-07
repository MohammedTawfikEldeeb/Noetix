import type { Highlight, TextAnchor } from '../../highlights/types/highlight.types';
import { videoRange } from '../../highlights/utils/highlight.utils';
import { buildStream, findSpan } from '../../pdf/reader/text-match';
import type { Segment } from '../../transcripts/types/transcript.types';

/**
 * Anchoring a highlight to a transcript. A refetched transcript replaces every segment, so a
 * highlight is found again by its time range and quoted text, never by segment number.
 * No DOM here: the side panel and the YouTube content script both use it.
 */

/** A character position inside one segment's text. */
export type SegmentPoint = { index: number; offset: number };
/** The part of one segment to paint; `to` is exclusive. */
export type SegmentSlice = { index: number; from: number; to: number };

const CONTEXT = 100;
const MAX_QUOTE = 20_000;
/** Seconds of leeway around a saved range, for captions that shift slightly between fetches. */
const SLACK = 2;

export type VideoSelection = { selected_text: string; anchor_data: Required<TextAnchor> };

export function buildVideoSelection(segments: readonly Segment[], start: SegmentPoint, end: SegmentPoint): VideoSelection | null {
  const starts: number[] = [];
  let joined = '';
  for (const segment of segments) {
    if (starts.length) joined += ' ';
    starts.push(joined.length);
    joined += segment.text;
  }
  if (starts[start.index] === undefined || starts[end.index] === undefined) return null;
  let from = starts[start.index]! + start.offset;
  let to = Math.min(starts[end.index]! + end.offset, joined.length);
  while (from < to && /\s/.test(joined[from]!)) from += 1;
  while (to > from && /\s/.test(joined[to - 1]!)) to -= 1;
  to = Math.min(to, from + MAX_QUOTE);
  if (to <= from) return null;
  const segmentAt = (position: number) => starts.findLastIndex((value) => value <= position);
  const first = segments[segmentAt(from)]!;
  const last = segments[segmentAt(to - 1)]!;
  const exact = joined.slice(from, to);
  return {
    selected_text: exact,
    anchor_data: {
      exact,
      prefix: joined.slice(Math.max(0, from - CONTEXT), from),
      suffix: joined.slice(to, to + CONTEXT),
      start_seconds: String(first.start_seconds),
      end_seconds: String(Math.round((last.start_seconds + (last.duration_seconds ?? 0)) * 1000) / 1000),
    },
  };
}

/**
 * Where a saved highlight sits in the transcript now. Empty when its text is no longer there
 * (for example after switching the transcript language): it then shows only in the list.
 */
export function locateHighlight(segments: readonly Segment[], highlight: Pick<Highlight, 'selected_text' | 'anchor_data'>): SegmentSlice[] {
  const range = videoRange(highlight.anchor_data);
  if (!range) return [];
  const inRange = segments.flatMap((segment, index) =>
    segment.start_seconds >= range.start - SLACK && segment.start_seconds <= range.end + SLACK ? [index] : []);
  if (!inRange.length) return [];
  // One neighbour on each side, so the saved surroundings can be compared.
  const first = Math.max(0, inRange[0]! - 1);
  const last = Math.min(segments.length - 1, inRange[inRange.length - 1]! + 1);
  const span = findSpan(buildStream(segments.slice(first, last + 1).map((segment) => segment.text)), highlight.anchor_data ?? { exact: highlight.selected_text });
  if (!span) return [];
  const slices: SegmentSlice[] = [];
  for (let chunk = span.start.chunk; chunk <= span.end.chunk; chunk += 1) {
    const index = first + chunk;
    const from = chunk === span.start.chunk ? span.start.offset : 0;
    const to = chunk === span.end.chunk ? span.end.offset : segments[index]!.text.length;
    if (to > from) slices.push({ index, from, to });
  }
  return slices;
}

export function highlightAt(segments: readonly Segment[], highlights: readonly Highlight[], point: SegmentPoint): Highlight | null {
  // The newest wins where two overlap, matching what is painted on top.
  return [...highlights].reverse().find((highlight) => locateHighlight(segments, highlight)
    .some((slice) => slice.index === point.index && point.offset >= slice.from && point.offset <= slice.to)) ?? null;
}

export function sortByTime(highlights: readonly Highlight[]): Highlight[] {
  const start = (highlight: Highlight) => videoRange(highlight.anchor_data)?.start ?? 0;
  return [...highlights].sort((a, b) => start(a) - start(b));
}
