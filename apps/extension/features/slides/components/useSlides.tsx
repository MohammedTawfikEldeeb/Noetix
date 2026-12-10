import { useCallback, useEffect, useState, type ReactNode } from 'react';
import type { DeckLength, ThemeId } from '@noetix/slides';
import { getCachedPreferencesSync, loadPreferences } from '../../preferences/services/preferences.service';
import { listDecks, type SlideSourceKind } from '../services/slides.api';
import { SlidesSheet } from './SlidesSheet';
import { SlidesTopButton } from './SlidesTopButton';

/**
 * Slides for a web page or a PDF: the topbar button (with the deck count) and the sheet it
 * opens. A video has its own wiring in VideoPanel, which also takes the player's button.
 */
export function useSlides({ apiBase, userId, kind, contentId, url, title, previewLanguage, outputLanguage }: {
  apiBase: string;
  userId: string;
  kind: Exclude<SlideSourceKind, 'youtube'>;
  /** The item's library id: null until it has been saved to the account. */
  contentId: string | null;
  url: string;
  title: string;
  previewLanguage: string;
  outputLanguage?: string | null;
}): { button: ReactNode; sheet: ReactNode } {
  const [sheet, setSheet] = useState<{ mode: 'make' | 'browse'; theme: ThemeId | null; length: DeckLength } | null>(null);
  const [count, setCount] = useState(0);

  useEffect(() => {
    setCount(0);
    if (!contentId) return;
    let cancelled = false;
    void listDecks(apiBase, { contentId }).then((items) => { if (!cancelled) setCount(items.length); }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [apiBase, contentId]);

  const open = useCallback(async (mode: 'make' | 'browse') => {
    const preferences = getCachedPreferencesSync(userId) ?? (await loadPreferences(apiBase, userId)).preferences;
    setSheet({ mode, theme: preferences.slide_theme, length: preferences.slide_length });
  }, [apiBase, userId]);

  const noun = kind === 'pdf' ? 'PDF' : 'page';
  const button = (
    <SlidesTopButton
      count={count}
      disabled={!contentId}
      title={count ? `Slides (${count})` : `Make slides from this ${noun}`}
      onClick={() => void open('browse')}
    />
  );
  const sheetNode = sheet && contentId ? (
    <SlidesSheet
      apiBase={apiBase}
      userId={userId}
      source={{ kind, contentId, url }}
      videoTitle={title}
      outputLanguage={outputLanguage}
      previewLanguage={previewLanguage}
      mode={sheet.mode}
      theme={sheet.theme}
      length={sheet.length}
      onClose={() => setSheet(null)}
      onDecksChanged={setCount}
    />
  ) : null;
  return { button, sheet: sheetNode };
}
