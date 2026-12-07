import type { SegmentPoint, SegmentSlice } from '../../video/utils/transcript-anchor';
import { HIGHLIGHT_COLORS, type HighlightColor } from '../types/highlight.types';

/**
 * The DOM side of transcript highlighting. A transcript list marks each row with
 * `data-segment-index` and its text element with `data-segment-text`.
 */

const textNodes = (element: Node): Text[] => {
  const walker = element.ownerDocument!.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  while (walker.nextNode()) nodes.push(walker.currentNode as Text);
  return nodes;
};

function offsetWithin(element: Node, container: Node, offset: number): number {
  const range = element.ownerDocument!.createRange();
  range.setStart(element, 0);
  range.setEnd(container, offset);
  return range.toString().length;
}

const indexOf = (textElement: Element) => Number(textElement.closest<HTMLElement>('[data-segment-index]')?.dataset.segmentIndex);

/** The selected stretch of transcript text, ignoring timestamps and anything outside the list. */
export function selectedPoints(list: Element, range: Range): { start: SegmentPoint; end: SegmentPoint } | null {
  const parts: SegmentSlice[] = [];
  for (const element of list.querySelectorAll('[data-segment-text]')) {
    if (!range.intersectsNode(element)) continue;
    const from = element.contains(range.startContainer) ? offsetWithin(element, range.startContainer, range.startOffset) : 0;
    const to = element.contains(range.endContainer) ? offsetWithin(element, range.endContainer, range.endOffset) : element.textContent!.length;
    if (to > from) parts.push({ index: indexOf(element), from, to });
  }
  if (!parts.length) return null;
  const first = parts[0]!;
  const last = parts[parts.length - 1]!;
  return { start: { index: first.index, offset: first.from }, end: { index: last.index, offset: last.to } };
}

/** The character a plain click landed on. */
export function clickedPoint(list: Element, range: Range): SegmentPoint | null {
  const node = range.startContainer;
  const element = (node.nodeType === Node.TEXT_NODE ? node.parentElement : node as Element)?.closest('[data-segment-text]');
  if (!element || !list.contains(element)) return null;
  return { index: indexOf(element), offset: offsetWithin(element, node, range.startOffset) };
}

function sliceRange(list: Element, slice: SegmentSlice): Range | null {
  const element = list.querySelector(`[data-segment-index="${slice.index}"] [data-segment-text]`);
  if (!element) return null;
  const range = element.ownerDocument.createRange();
  let before = 0;
  let started = false;
  for (const node of textNodes(element)) {
    const end = before + node.length;
    if (!started && slice.from <= end) { range.setStart(node, Math.max(0, slice.from - before)); started = true; }
    if (started && slice.to <= end) { range.setEnd(node, slice.to - before); return range; }
    before = end;
  }
  return null;
}

/** Paints with the CSS Custom Highlight API, so the transcript markup stays untouched. */
export function paintTranscript(list: Element, passages: ReadonlyArray<{ color: HighlightColor; slices: readonly SegmentSlice[] }>): void {
  if (!window.CSS?.highlights) return;
  for (const color of HIGHLIGHT_COLORS) {
    const ranges = passages.filter((passage) => passage.color === color)
      .flatMap((passage) => passage.slices.map((slice) => sliceRange(list, slice)))
      .filter((range): range is Range => range !== null);
    if (ranges.length) CSS.highlights.set(`noetix-t-${color}`, new Highlight(...ranges));
    else CSS.highlights.delete(`noetix-t-${color}`);
  }
}
