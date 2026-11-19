export type HighlightColor = 'blue' | 'yellow' | 'green' | 'pink';

export const HIGHLIGHT_COLORS: readonly HighlightColor[] = ['blue', 'yellow', 'green', 'pink'];

/**
 * Text-quote anchor stored in `highlights.anchor_data`. It does not depend on
 * DOM positions, so it survives layout changes: the page agent re-finds
 * `exact`, disambiguated by up to 100 characters of `prefix`/`suffix`.
 */
export type TextAnchor = {
  exact: string;
  prefix: string;
  suffix: string;
};

export type Highlight = {
  id: string;
  selected_text: string;
  color: HighlightColor;
  anchor_data: TextAnchor | null;
  /** Present for time-based (YouTube) highlights; the backend currently accepts webpage highlights only. */
  start_seconds?: number | null;
};

export type HighlightCreateInput = {
  selected_text: string;
  color: HighlightColor;
  anchor_data: TextAnchor | null;
};
