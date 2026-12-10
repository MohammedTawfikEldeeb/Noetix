import { useEffect, useRef, useState } from 'react';
import type { Deck } from '@noetix/slides';
import { saveDeck, type SavedDeck } from './decks.api';

export type SaveStatus = 'saved' | 'unsaved' | 'saving' | 'error' | 'conflict';

const DELAY = 1_200;

/**
 * Saves the editor's deck a moment after each change, against the revision it was loaded or
 * last saved at. A deck changed elsewhere meanwhile (409) is handed to `onConflict` with the
 * stored version. Unsaved changes are sent with `keepalive` when the page is left.
 */
export function useDeckAutosave(token: string, saved: SavedDeck | null, deck: Deck | null, onConflict: (current: SavedDeck) => void) {
  const [status, setStatus] = useState<SaveStatus>('saved');
  const revision = useRef(saved?.revision ?? 1);
  const lastSaved = useRef<string>(saved ? JSON.stringify(saved.deck) : '');
  const inFlight = useRef(false);
  const latest = useRef<Deck | null>(deck);
  const conflictRef = useRef(onConflict);
  conflictRef.current = onConflict;
  latest.current = deck;

  // A freshly loaded deck (first open or after a conflict) is the saved baseline.
  useEffect(() => {
    if (!saved) return;
    revision.current = saved.revision;
    lastSaved.current = JSON.stringify(saved.deck);
    setStatus('saved');
  }, [saved]);

  const flush = async () => {
    if (!saved || !latest.current || inFlight.current) return;
    const body = JSON.stringify(latest.current);
    if (body === lastSaved.current) { setStatus('saved'); return; }
    inFlight.current = true;
    setStatus('saving');
    try {
      const result = await saveDeck(token, saved.id, revision.current, latest.current);
      if (!result.ok) {
        setStatus('conflict');
        conflictRef.current(result.conflict);
        return;
      }
      revision.current = result.saved.revision;
      lastSaved.current = body;
      const pending = JSON.stringify(latest.current) !== body;
      setStatus(pending ? 'unsaved' : 'saved');
      // Edits made while this save was in flight get their own save.
      if (pending) window.setTimeout(() => void flushRef.current(), DELAY);
    } catch {
      setStatus('error');
    } finally {
      inFlight.current = false;
    }
  };

  const flushRef = useRef(flush);
  flushRef.current = flush;

  useEffect(() => {
    if (!saved || !deck) return;
    if (JSON.stringify(deck) === lastSaved.current) return;
    setStatus('unsaved');
    const timer = window.setTimeout(() => void flush(), DELAY);
    return () => window.clearTimeout(timer);
    // flush reads refs; the deck is what schedules a save.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deck, saved?.id]);

  const savedRef = useRef(saved);
  const tokenRef = useRef(token);
  savedRef.current = saved;
  tokenRef.current = token;
  useEffect(() => {
    const leave = () => {
      const current = savedRef.current;
      if (!current || !latest.current || inFlight.current) return;
      if (JSON.stringify(latest.current) === lastSaved.current) return;
      void saveDeck(tokenRef.current, current.id, revision.current, latest.current, { keepalive: true }).catch(() => undefined);
    };
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (latest.current && JSON.stringify(latest.current) !== lastSaved.current) event.preventDefault();
    };
    window.addEventListener('pagehide', leave);
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      window.removeEventListener('pagehide', leave);
      window.removeEventListener('beforeunload', onBeforeUnload);
      // Leaving the editor inside the app (back to the item) saves what is pending.
      leave();
    };
  }, []);

  return { status, saveNow: flush };
}
