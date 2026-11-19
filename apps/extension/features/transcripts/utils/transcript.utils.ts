import type { Segment } from '../types/transcript.types';

/**
 * Cheap, deterministic version stamp for a transcript. Generated artifacts
 * (summaries) record it so they are invalidated when the transcript changes.
 * FNV-1a over the segment text and start times — no crypto needed.
 */
export function transcriptFingerprint(segments: readonly Segment[]): string | null {
  if (!segments.length) return null;
  let hash = 0x811c9dc5;
  for (const segment of segments) {
    const part = `${segment.start_seconds}|${segment.text}\n`;
    for (let i = 0; i < part.length; i += 1) {
      hash ^= part.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
  }
  return `${segments.length}:${hash.toString(16)}`;
}

/** Transcript text around a moment, used as a note's source passage. */
export function transcriptContextAt(seconds: number | null, segments: readonly Segment[]): string {
  if (seconds === null || !segments.length) return '';
  const nearestIndex = segments.reduce((nearest, segment, index) =>
    Math.abs(segment.start_seconds - seconds) < Math.abs(segments[nearest]!.start_seconds - seconds) ? index : nearest, 0);
  const nearby = segments.slice(Math.max(0, nearestIndex - 2), Math.min(segments.length, nearestIndex + 3));
  return nearby.map(({ text }) => text.trim()).filter(Boolean).join(' ').slice(0, 2_000);
}
