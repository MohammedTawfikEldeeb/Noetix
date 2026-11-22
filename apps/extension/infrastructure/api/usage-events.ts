/**
 * A one-way channel from the API layer to whoever shows usage or the chosen model.
 *
 * The backend returns what is left of the allowance a request just spent, with every AI
 * response, so the display stays current without polling. The API layer publishes here and
 * never imports a feature; the models feature subscribes.
 */

type Listener<T> = (value: T) => void;

/** `{ chat_messages: { used: 7, limit: 20, ... } }` as the backend reported it. */
export type UsageUpdate = Record<string, Record<string, unknown>>;

const usageListeners = new Set<Listener<UsageUpdate>>();
const rejectedListeners = new Set<() => void>();

const subscribe = <T>(set: Set<T>, listener: T) => {
  set.add(listener);
  return () => { set.delete(listener); };
};

export const subscribeToUsage = (listener: Listener<UsageUpdate>) => subscribe(usageListeners, listener);
export const subscribeToModelRejected = (listener: () => void) => subscribe(rejectedListeners, listener);

/** Reports the quota state found in a response body or SSE event, if it carries one. */
export function publishUsageFrom(body: unknown): void {
  const usage = (body as { usage?: unknown } | null)?.usage;
  if (!usage || typeof usage !== 'object' || Array.isArray(usage)) return;
  const entries = Object.entries(usage as Record<string, unknown>).filter(
    (entry): entry is [string, Record<string, unknown>] =>
      Boolean(entry[1]) && typeof entry[1] === 'object' && !Array.isArray(entry[1]),
  );
  if (entries.length) usageListeners.forEach((listener) => listener(Object.fromEntries(entries)));
}

/** The backend refused the chosen model (not in plan, or no longer offered). */
export function publishModelRejected(): void {
  rejectedListeners.forEach((listener) => listener());
}

export const isModelRejection = (code: unknown): boolean => code === 'model_not_in_plan' || code === 'unknown_model';
