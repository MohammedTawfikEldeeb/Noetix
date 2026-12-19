/** The few extension types and helpers the export writers (copied from apps/extension) use. */
export type HighlightColor = 'blue' | 'yellow' | 'green' | 'pink' | 'purple' | 'orange' | 'red';
export type Highlight = { id: string; selected_text: string; color: HighlightColor | string; anchor_data: Record<string, string> | null | undefined };
export type Note = { id: string; body: string; start_seconds?: number | null; source_text?: string | null; created_at?: string | null };
export type Segment = { text: string; start_seconds: number; duration_seconds?: number | null };

export function displayVideoTitle(title: string): string {
  return title.replace(/\s*-\s*YouTube\s*$/i, '').trim() || 'YouTube video';
}

export function formatTimestamp(seconds: number): string {
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h ? `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function videoRange(anchor: unknown): { start: number; end: number } | null {
  const raw = (anchor ?? {}) as Record<string, unknown>;
  if (raw.start_seconds == null || raw.end_seconds == null) return null;
  const start = Number(raw.start_seconds);
  const end = Number(raw.end_seconds);
  return Number.isFinite(start) && Number.isFinite(end) && start >= 0 && end >= start ? { start, end } : null;
}
