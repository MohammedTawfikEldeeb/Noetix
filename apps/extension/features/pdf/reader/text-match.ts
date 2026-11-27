/**
 * Finding a saved highlight in a rendered PDF page. The page's text layer is many small
 * spans, and the same passage can differ in spacing, hyphenation, ligatures or case from
 * what was saved, so both sides are compared in a reduced "searchable" form that remembers
 * where every character came from.
 */

export type TextPosition = { chunk: number; offset: number };
/** `end.offset` is exclusive, like a DOM range. */
export type TextSpan = { start: TextPosition; end: TextPosition };

export type TextStream = { text: string; from: TextPosition[]; to: number[] };

const IGNORED = /[\s­-]/;
/** A passage running onto another page must overlap this much to be painted there. */
const MIN_OVERLAP = 20;
/** Shorter passages ("the model") repeat often, so their saved surroundings must agree. */
const SHORT_PASSAGE = 40;
const CONTEXT = 12;

export function buildStream(chunks: readonly string[]): TextStream {
  let text = '';
  const from: TextPosition[] = [];
  const to: number[] = [];
  chunks.forEach((chunk, chunkIndex) => {
    let offset = 0;
    for (const character of chunk) {
      for (const reduced of character.normalize('NFKC').toLowerCase()) {
        if (IGNORED.test(reduced)) continue;
        for (let unit = 0; unit < reduced.length; unit += 1) {
          text += reduced[unit];
          from.push({ chunk: chunkIndex, offset });
          to.push(offset + character.length);
        }
      }
      offset += character.length;
    }
  });
  return { text, from, to };
}

export const reduceText = (value: string): string => buildStream([value]).text;

function spanAt(stream: TextStream, start: number, length: number): TextSpan {
  const last = start + length - 1;
  return { start: stream.from[start]!, end: { chunk: stream.from[last]!.chunk, offset: stream.to[last]! } };
}

/** How many of the saved surroundings agree with the text around `at`. */
function contextScore(haystack: string, at: number, length: number, prefix: string, suffix: string): number {
  const before = prefix.slice(-CONTEXT);
  const after = suffix.slice(0, CONTEXT);
  return (before && haystack.slice(0, at).endsWith(before) ? 1 : 0) + (after && haystack.slice(at + length).startsWith(after) ? 1 : 0);
}

/**
 * Where `exact` is on this page, or null. With several occurrences, the one whose
 * surroundings match wins. A passage that continues from or onto another page is matched
 * by the part on this one.
 */
export function findSpan(stream: TextStream, anchor: { exact: string; prefix?: string; suffix?: string }): TextSpan | null {
  const needle = reduceText(anchor.exact);
  const haystack = stream.text;
  if (!needle || !haystack) return null;
  const prefix = reduceText(anchor.prefix ?? '');
  const suffix = reduceText(anchor.suffix ?? '');

  let best: { at: number; score: number } | null = null;
  for (let at = haystack.indexOf(needle); at >= 0; at = haystack.indexOf(needle, at + 1)) {
    const score = contextScore(haystack, at, needle.length, prefix, suffix);
    if (!best || score > best.score) best = { at, score };
  }
  if (best) {
    if (needle.length < SHORT_PASSAGE && (prefix || suffix) && best.score === 0) return null;
    return spanAt(stream, best.at, needle.length);
  }

  if (needle.length <= MIN_OVERLAP) return null;
  // This whole page lies inside the passage.
  if (haystack.length >= MIN_OVERLAP && needle.includes(haystack)) return spanAt(stream, 0, haystack.length);
  // The passage starts at the bottom of this page…
  for (let length = Math.min(needle.length - 1, haystack.length); length >= MIN_OVERLAP; length -= 1) {
    if (haystack.endsWith(needle.slice(0, length))) return spanAt(stream, haystack.length - length, length);
  }
  // …or ends at the top of it.
  for (let length = Math.min(needle.length - 1, haystack.length); length >= MIN_OVERLAP; length -= 1) {
    if (haystack.startsWith(needle.slice(needle.length - length))) return spanAt(stream, 0, length);
  }
  return null;
}
