/**
 * A one-way channel from the API layer to whoever shows credits or the chosen model.
 *
 * The backend returns the remaining balance with every AI response, so the display stays
 * current without polling. The API layer publishes here and never imports a feature; the
 * models feature subscribes.
 */

type Listener<T> = (value: T) => void;

const balanceListeners = new Set<Listener<number>>();
const rejectedListeners = new Set<() => void>();

const subscribe = <T>(set: Set<T>, listener: T) => {
  set.add(listener);
  return () => { set.delete(listener); };
};

export const subscribeToBalance = (listener: Listener<number>) => subscribe(balanceListeners, listener);
export const subscribeToModelRejected = (listener: () => void) => subscribe(rejectedListeners, listener);

/** Reports a remaining balance (whole credits) found in a response body or SSE event. */
export function publishCreditsFrom(body: unknown): void {
  const credits = (body as { credits?: { balance?: unknown } } | null)?.credits;
  const balance = credits?.balance;
  if (typeof balance === 'number' && Number.isFinite(balance)) balanceListeners.forEach((listener) => listener(balance));
}

/** The backend refused the chosen model (not in plan, or no longer offered). */
export function publishModelRejected(): void {
  rejectedListeners.forEach((listener) => listener());
}

export const isModelRejection = (code: unknown): boolean => code === 'model_not_in_plan' || code === 'unknown_model';
