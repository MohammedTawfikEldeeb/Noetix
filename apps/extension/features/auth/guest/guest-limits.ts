import { ApiRequestError } from '../../../infrastructure/api/api-errors';
import { chromeStorage, type KeyValueStorage } from '../../../infrastructure/storage/chrome-storage';

/**
 * What a signed-out user may save on this device. These two never reach the server, so they are
 * counted here, across webpages and videos. AI uses (summary, AI note, chat, transcript) are
 * limited by the backend per IP; see app/auth/rate_limit.py.
 */
export const GUEST_LOCAL_LIMITS = { highlight: 2, note: 1 } as const;

export type GuestLocalUse = keyof typeof GUEST_LOCAL_LIMITS;

const STORAGE_KEY = 'noetix.guestUsage.v1';

const MESSAGES: Record<GuestLocalUse, string> = {
  highlight: 'You’ve used your 2 free highlights. Sign in to keep highlighting; it’s free.',
  note: 'You’ve used your free note. Sign in to write more; it’s free.',
};

/** The same refusal the backend sends, so one sign-in prompt handles both. */
export const signInRequiredError = (message: string): ApiRequestError => new ApiRequestError(message, 429, 'sign_in_required');

async function readUses(storage: KeyValueStorage): Promise<Partial<Record<GuestLocalUse, number>>> {
  const stored = await storage.get<Record<string, unknown>>(STORAGE_KEY);
  const value = stored[STORAGE_KEY];
  return typeof value === 'object' && value !== null ? value as Partial<Record<GuestLocalUse, number>> : {};
}

/**
 * Runs `save` if the guest has a use left, and counts it only once it succeeded. Deleting what
 * was saved does not give the use back.
 */
export async function spendGuestUse<T>(use: GuestLocalUse, save: () => Promise<T>, storage: KeyValueStorage = chromeStorage): Promise<T> {
  if (((await readUses(storage))[use] ?? 0) >= GUEST_LOCAL_LIMITS[use]) throw signInRequiredError(MESSAGES[use]);
  const result = await save();
  const uses = await readUses(storage);
  await storage.set({ [STORAGE_KEY]: { ...uses, [use]: (uses[use] ?? 0) + 1 } });
  return result;
}
