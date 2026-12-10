export type HighlightColor = 'blue' | 'yellow' | 'green' | 'pink' | 'purple' | 'orange' | 'red';

export const HIGHLIGHT_COLORS: readonly HighlightColor[] = ['blue', 'yellow', 'green', 'pink', 'purple', 'orange', 'red'];

/**
 * Text-quote anchor stored in `highlights.anchor_data`. It does not depend on
 * DOM positions, so it survives layout changes: the page agent re-finds
 * `exact`, disambiguated by up to 100 characters of `prefix`/`suffix`.
 */
export type TextAnchor = {
  exact: string;
  prefix: string;
  suffix: string;
  /** Videos only: the passage's time range, as strings like every anchor value. */
  start_seconds?: string;
  end_seconds?: string;
};

export type Highlight = {
  id: string;
  selected_text: string;
  color: HighlightColor;
  anchor_data: TextAnchor | null;
  created_at?: string | null;
};

export type HighlightCreateInput = {
  selected_text: string;
  color: HighlightColor;
  anchor_data: TextAnchor | null;
};
