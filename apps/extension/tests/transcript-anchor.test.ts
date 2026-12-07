import { describe, expect, it } from 'vitest';
import { normalizeAnchor } from '../features/highlights/utils/highlight.utils';
import { noteForHighlight } from '../features/video/utils/highlight-notes';
import { buildVideoSelection, highlightAt, locateHighlight } from '../features/video/utils/transcript-anchor';

const segments = [
  { text: 'and that is why the model learns', start_seconds: 130, duration_seconds: 4 },
  { text: 'the residual stream carries every', start_seconds: 134, duration_seconds: 4 },
  { text: "layer's output forward", start_seconds: 138, duration_seconds: 4 },
  { text: 'so the next block can read it', start_seconds: 142, duration_seconds: 5 },
];
const picked = buildVideoSelection(segments, { index: 1, offset: 0 }, { index: 2, offset: segments[2]!.text.length })!;

describe('video transcript anchors', () => {
  it('quotes a selection across lines with its time range and surroundings', () => {
    expect(picked.selected_text).toBe("the residual stream carries every layer's output forward");
    expect(picked.anchor_data).toMatchObject({ start_seconds: '134', end_seconds: '142' });
    expect(picked.anchor_data.prefix.endsWith('the model learns ')).toBe(true);
    expect(picked.anchor_data.suffix.startsWith(' so the next')).toBe(true);
  });

  it('survives the stored anchor normalization unchanged', () => {
    expect(JSON.stringify(normalizeAnchor(picked.anchor_data))).toBe(JSON.stringify(picked.anchor_data));
  });

  it('trims whitespace so a line the selection barely touched is not part of it', () => {
    const trimmed = buildVideoSelection(segments, { index: 0, offset: segments[0]!.text.length }, { index: 1, offset: 12 })!;
    expect(trimmed.selected_text).toBe('the residual');
    expect(trimmed.anchor_data.start_seconds).toBe('134');
    expect(buildVideoSelection(segments, { index: 0, offset: 3 }, { index: 0, offset: 4 })).toBeNull();
  });

  it('finds the passage again, also after the transcript is split differently', () => {
    expect(locateHighlight(segments, picked)).toEqual([
      { index: 1, from: 0, to: segments[1]!.text.length },
      { index: 2, from: 0, to: segments[2]!.text.length },
    ]);
    const resplit = [{ text: "the residual stream carries every layer's output forward so", start_seconds: 134.4 }];
    expect(locateHighlight(resplit, picked)).toEqual([{ index: 0, from: 0, to: picked.selected_text.length }]);
  });

  it('paints nothing when the text is gone, as after a language switch', () => {
    expect(locateHighlight(segments.map((segment) => ({ ...segment, text: 'نص آخر تماما' })), picked)).toEqual([]);
  });

  it('resolves clicks and annotations', () => {
    const saved = { id: 'h1', color: 'yellow' as const, ...picked };
    expect(highlightAt(segments, [saved], { index: 2, offset: 3 })?.id).toBe('h1');
    expect(highlightAt(segments, [saved], { index: 3, offset: 3 })).toBeNull();
    const note = { id: 'n1', body: 'why', start_seconds: 134, source_text: picked.selected_text };
    expect(noteForHighlight(saved, [note])?.id).toBe('n1');
    expect(noteForHighlight(saved, [{ ...note, start_seconds: 10 }])).toBeNull();
  });
});
