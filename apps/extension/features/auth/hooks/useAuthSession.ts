import { clearModelData } from '../../models/services/model-store';
import { useEffect, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { removeUserContentCache } from '../../content/cache/content-cache.client';
import { clearPreferences } from '../../preferences/services/preferences.service';
import { supabase } from '../services/auth.service';
import {
  clearPendingAuthSession,
  parsePendingAuthSession,
  PENDING_AUTH_SESSION_KEY,
  readPendingAuthSession,
  type PendingAuthSession,
} from '../session/auth-handoff';

async function applyHandoff(pending: PendingAuthSession | null): Promise<Session | null> {
  if (!pending) return null;
  const result = await supabase.auth.setSession({ access_token: pending.accessToken, refresh_token: pending.refreshToken });
  // Consume the hand-off either way: a rejected token must not be retried forever.
  await clearPendingAuthSession();
  if (result.error) {
    console.warn('[Noetix] Website sign-in hand-off was rejected:', result.error.message);
    return null;
  }
  return result.data.session;
}

/** Local data removed when a user signs out. Their backend data is untouched. */
async function cleanUpSignedOutUser(userId: string): Promise<void> {
  const results = await Promise.allSettled([removeUserContentCache(userId), clearPreferences(userId), clearModelData(userId)]);
  for (const result of results) {
    if (result.status === 'rejected') console.warn('[Noetix] Sign-out cleanup step failed:', result.reason);
  }
}

/**
 * Supabase session state for the side panel: restores the persisted session,
 * applies website hand-offs, follows token refreshes, and cleans up the
 * previous user's local data on sign-out.
 */
export function useAuthSession(): { session: Session | null; ready: boolean } {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const previousUserId = useRef<string | null>(null);

  useEffect(() => {
    let active = true;
    void (async () => {
      const [restored, handedOff] = await Promise.all([
        supabase.auth.getSession(),
        readPendingAuthSession().then(applyHandoff).catch((error: unknown) => {
          console.warn('[Noetix] Could not apply the website sign-in:', error);
          return null;
        }),
      ]);
      if (!active) return;
      setSession(handedOff ?? restored.data.session);
      setReady(true);
    })();

    const onStorageChanged = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if ((area === 'session' || area === 'local') && changes[PENDING_AUTH_SESSION_KEY]?.newValue) {
        void applyHandoff(parsePendingAuthSession(changes[PENDING_AUTH_SESSION_KEY].newValue))
          .then((next) => { if (next && active) setSession(next); });
      }
    };
    chrome.storage.onChanged.addListener(onStorageChanged);
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, next) => {
      if (!active) return;
      setSession(next);
      setReady(true);
    });
    return () => {
      active = false;
      subscription.unsubscribe();
      chrome.storage.onChanged.removeListener(onStorageChanged);
    };
  }, []);

  const userId = session?.user.id ?? null;
  useEffect(() => {
    if (!ready) return;
    const previous = previousUserId.current;
    previousUserId.current = userId;
    // Same rule as before the refactor: clean up only on sign-out, not on account switch.
    if (previous && !userId) void cleanUpSignedOutUser(previous);
  }, [userId, ready]);

  return { session, ready };
}
