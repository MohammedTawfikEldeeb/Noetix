import type { Session } from '@supabase/supabase-js';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { apiBase, supabase } from './supabase';
import { setTokenGetter } from './api';

type AuthState = { session: Session | null; ready: boolean };
export const AuthCtx = createContext<AuthState>({ session: null, ready: false });

setTokenGetter(async () => (await supabase.auth.getSession()).data.session?.access_token ?? null);

/** Tells the API about each new sign-in once (it logs it and sends the welcome email), as the first website does. */
const SIGNIN_KEY = 'noetix.recordedSignIn.v1';
async function recordSignIn(session: Session) {
  const mark = `${session.user.id}:${session.user.last_sign_in_at ?? ''}`;
  if (localStorage.getItem(SIGNIN_KEY) === mark) return;
  try {
    const response = await fetch(`${apiBase()}/auth/session`, { method: 'POST', headers: { Authorization: `Bearer ${session.access_token}` } });
    if (response.ok) localStorage.setItem(SIGNIN_KEY, mark);
  } catch {
    /* the next page load tries again */
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ session: null, ready: false });
  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((_event, session) => setState({ session, ready: true }));
    void supabase.auth.getSession().then(({ data: d }) => setState({ session: d.session, ready: true }));
    return () => data.subscription.unsubscribe();
  }, []);
  useEffect(() => {
    if (state.session) void recordSignIn(state.session);
  }, [state.session]);
  return <AuthCtx.Provider value={state}>{children}</AuthCtx.Provider>;
}

export const useAuth = () => useContext(AuthCtx);

export async function signInWithGoogle(next: string, handoffSearch?: string) {
  const query = handoffSearch
    ? (handoffSearch.startsWith('?') ? handoffSearch : `?${handoffSearch}`)
    : `?next=${encodeURIComponent(next)}`;
  const redirectTo = `${window.location.origin}/login${query}`;
  const { error } = await supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo, queryParams: { prompt: 'select_account' } } });
  if (error) throw error;
}

export async function signOut() {
  const token = (await supabase.auth.getSession()).data.session?.access_token;
  if (token) await fetch(`${apiBase()}/auth/logout`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } }).catch(() => undefined);
  await supabase.auth.signOut();
}

export function displayName(session: Session | null): string {
  const meta = session?.user.user_metadata as Record<string, unknown> | undefined;
  const name = (typeof meta?.full_name === 'string' && meta.full_name) || (typeof meta?.name === 'string' && meta.name) || session?.user.email?.split('@')[0] || 'You';
  return String(name);
}
export function avatarUrl(session: Session | null): string | null {
  const meta = session?.user.user_metadata as Record<string, unknown> | undefined;
  return typeof meta?.avatar_url === 'string' ? meta.avatar_url : null;
}
