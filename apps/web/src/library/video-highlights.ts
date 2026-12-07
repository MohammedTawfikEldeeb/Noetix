import type { HighlightColor, LibraryHighlight, TranscriptSegment } from './library.types';

/** Seconds into the video, or `null` for a page or PDF highlight. */
export function highlightStart(highlight: LibraryHighlight): number | null {
  const value = highlight.anchor_data?.start_seconds;
  return value !== undefined && Number.isFinite(Number(value)) ? Number(value) : null;
}

export type TranscriptPart = { text: string; color: HighlightColor | null };

/**
 * Each transcript line split into plain and highlighted parts. A highlight is found by its
 * time range and quoted text (ignoring spacing), as the extension does.
 */
export function highlightTranscript(segments: readonly TranscriptSegment[], highlights: readonly LibraryHighlight[]): TranscriptPart[][] {
  const colors = segments.map((segment) => new Array<HighlightColor | null>(segment.text.length).fill(null));
  for (const highlight of highlights) {
    const start = highlightStart(highlight);
    if (start === null) continue;
    const end = Number(highlight.anchor_data?.end_seconds ?? start);
    let haystack = '';
    const from: Array<[number, number]> = [];
    segments.forEach((segment, index) => {
      if (segment.start_seconds < start - 2 || segment.start_seconds > end + 2) return;
      for (let offset = 0; offset < segment.text.length; offset += 1) {
        if (/\s/.test(segment.text[offset]!)) continue;
        haystack += segment.text[offset];
        from.push([index, offset]);
      }
    });
    const needle = highlight.selected_text.replace(/\s+/g, '');
    const at = needle ? haystack.indexOf(needle) : -1;
    if (at < 0) continue;
    const [firstIndex, firstOffset] = from[at]!;
    const [lastIndex, lastOffset] = from[at + needle.length - 1]!;
    for (let index = firstIndex; index <= lastIndex; index += 1) {
      colors[index]!.fill(highlight.color, index === firstIndex ? firstOffset : 0, index === lastIndex ? lastOffset + 1 : undefined);
    }
  }
  return segments.map((segment, index) => {
    const parts: TranscriptPart[] = [];
    for (let offset = 0; offset < segment.text.length; offset += 1) {
      const color = colors[index]![offset] ?? null;
      const last = parts[parts.length - 1];
      if (last && last.color === color) last.text += segment.text[offset];
      else parts.push({ text: segment.text[offset]!, color });
    }
    return parts;
  });
}
