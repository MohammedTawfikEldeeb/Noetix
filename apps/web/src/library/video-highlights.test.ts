import { describe, expect, it } from 'vitest';
import type { LibraryHighlight } from './library.types';
import { highlightTranscript } from './video-highlights';

const segments = [
  { text: 'the residual stream', start_seconds: 10, duration_seconds: 4 },
  { text: 'carries every output', start_seconds: 14, duration_seconds: 4 },
];
const highlight: LibraryHighlight = {
  id: 'h1', selected_text: 'stream carries', color: 'green', created_at: null,
  anchor_data: { exact: 'stream carries', start_seconds: '10', end_seconds: '18' },
};

describe('highlightTranscript', () => {
  it('marks a passage that runs across two lines', () => {
    expect(highlightTranscript(segments, [highlight])).toEqual([
      [{ text: 'the residual ', color: null }, { text: 'stream', color: 'green' }],
      [{ text: 'carries', color: 'green' }, { text: ' every output', color: null }],
    ]);
  });

  it('leaves the transcript plain when the text is no longer there', () => {
    expect(highlightTranscript(segments, [{ ...highlight, selected_text: 'gone' }])[0]).toEqual([{ text: 'the residual stream', color: null }]);
  });
});
