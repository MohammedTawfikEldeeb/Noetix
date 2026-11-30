/**
 * Account deletion (`DELETE /auth/account`). The API asks for a Google sign-in from the last few
 * minutes; when it does, the user signs in again and confirms once more on return.
 */

/** Remembers which account asked to be deleted while the browser is away at Google. */
const PENDING_KEY = 'noetix.pendingAccountDeletion.v1';
export const CONFIRM_PARAM = 'confirmDelete';
export const RETURN_PATH = `/account/preferences?${CONFIRM_PARAM}=1#delete-account`;

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export async function requestAccountDeletion(
  token: string,
  apiBase: string,
  request: typeof fetch = (input, init) => fetch(input, init),
): Promise<'deleted' | 'sign-in-again'> {
  const response = await request(`${apiBase}/auth/account`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ confirmation: 'DELETE' }),
  });
  if (response.ok) return 'deleted';
  if (response.status === 403) return 'sign-in-again';
  const body = await response.json().catch(() => null) as { detail?: unknown } | null;
  throw new Error(typeof body?.detail === 'string' ? body.detail : 'We could not delete your account. Try again in a minute.');
}

export function rememberPendingDeletion(userId: string, store: Store = window.sessionStorage): void {
  store.setItem(PENDING_KEY, userId);
}

/**
 * What to do on the page the user came back to. Google lets them pick any account: deletion is
 * only offered again to the account that asked for it. Read once.
 */
export function resumePendingDeletion(search: string, userId: string, store: Store = window.sessionStorage): 'confirm' | 'other-account' | 'none' {
  if (new URLSearchParams(search).get(CONFIRM_PARAM) !== '1') return 'none';
  const asked = store.getItem(PENDING_KEY);
  store.removeItem(PENDING_KEY);
  if (!asked) return 'none';
  return asked === userId ? 'confirm' : 'other-account';
}
