import { HIGHLIGHT_COLORS, type Highlight, type HighlightColor, type TextAnchor } from '../types/highlight.types';

export function isHighlightColor(value: unknown): value is HighlightColor {
  return typeof value === 'string' && (HIGHLIGHT_COLORS as readonly string[]).includes(value);
}

/** Normalizes an untrusted anchor (from a content script or old cache) to the stored shape and limits. */
export function normalizeAnchor(value: unknown): TextAnchor | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  const exact = String(raw.exact ?? '').slice(0, 20_000);
  if (!exact) return null;
  const anchor: TextAnchor = { exact, prefix: String(raw.prefix ?? '').slice(0, 100), suffix: String(raw.suffix ?? '').slice(0, 100) };
  const range = videoRange(raw);
  if (range) {
    anchor.start_seconds = String(range.start);
    anchor.end_seconds = String(range.end);
  }
  return anchor;
}

/** The time range of a video highlight, or `null` for a page or PDF anchor. */
export function videoRange(anchor: unknown): { start: number; end: number } | null {
  const raw = (anchor ?? {}) as Record<string, unknown>;
  if (raw.start_seconds == null || raw.end_seconds == null) return null;
  const start = Number(raw.start_seconds);
  const end = Number(raw.end_seconds);
  return Number.isFinite(start) && Number.isFinite(end) && start >= 0 && end >= start ? { start, end } : null;
}

/** Same identity rule as the backend: selected text plus anchor. */
export function isSameHighlightTarget(highlight: Pick<Highlight, 'selected_text' | 'anchor_data'>, text: string, anchor: TextAnchor | null): boolean {
  return highlight.selected_text === text
    && JSON.stringify(highlight.anchor_data ?? null) === JSON.stringify(anchor ?? null);
}

/** Coerces a backend or legacy-cache row into a `Highlight`. */
export function toHighlight(row: { id: string; selected_text: string; color?: unknown; anchor_data?: unknown }): Highlight {
  return {
    id: row.id,
    selected_text: row.selected_text,
    color: isHighlightColor(row.color) ? row.color : 'yellow',
    anchor_data: normalizeAnchor(row.anchor_data),
  };
}
