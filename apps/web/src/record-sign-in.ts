/**
 * Tells the API about a new sign-in (`POST /auth/session`). The API logs the login and sends the
 * welcome email, once per account. Google sign-in happens between the browser and Supabase, so
 * without this call the API never hears about it.
 */

const KEY = 'noetix.recordedSignIn.v1';

export type SignIn = { access_token: string; user: { id: string; last_sign_in_at?: string } };

type Store = Pick<Storage, 'getItem' | 'setItem'>;

const inFlight = new Set<string>();

/** One report per sign-in: reloads and token refreshes keep the same `last_sign_in_at`. */
export async function recordSignIn(
  session: SignIn,
  apiBase: string,
  store: Store = window.localStorage,
  request: typeof fetch = (input, init) => fetch(input, init),
): Promise<void> {
  const mark = `${session.user.id}:${session.user.last_sign_in_at ?? ''}`;
  if (inFlight.has(mark) || store.getItem(KEY) === mark) return;
  inFlight.add(mark);
  try {
    const response = await request(`${apiBase}/auth/session`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${session.access_token}` },
    });
    // Marked only once the API has it, so a failed report is tried again on the next page load.
    if (response.ok) store.setItem(KEY, mark);
  } catch {
    // Offline or the API is restarting: sign-in itself is unaffected.
  } finally {
    inFlight.delete(mark);
  }
}
