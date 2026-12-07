import type { HighlightColor } from '../../highlights/types/highlight.types';
import { isHighlightColor } from '../../highlights/utils/highlight.utils';

/** The last color used. Extension pages and the background only: content scripts cannot read storage. */
const KEY = 'noetixHighlightColor';

export async function readHighlightColor(): Promise<HighlightColor> {
  const stored = (await chrome.storage.local.get(KEY))[KEY];
  return isHighlightColor(stored) ? stored : 'yellow';
}

export async function rememberHighlightColor(color: HighlightColor): Promise<void> {
  await chrome.storage.local.set({ [KEY]: color });
}
