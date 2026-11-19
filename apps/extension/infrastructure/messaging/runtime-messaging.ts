/**
 * Typed request/response messaging between extension contexts.
 *
 * Requests are `{ type, payload }`; handlers answer with a `RuntimeResponse`.
 * Feature modules define their own message contracts on top of this.
 */

export type RuntimeRequest<TType extends string = string, TPayload = unknown> = {
  type: TType;
  payload: TPayload;
};

export type RuntimeResponse<T> = { ok: true; data: T } | { ok: false; error: string };

export class RuntimeMessageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RuntimeMessageError';
  }
}

/** Thrown by handlers for malformed payloads; reported to the sender, never retried. */
export class InvalidMessageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidMessageError';
  }
}

/** Sends a request to the background and unwraps its typed response. */
export function sendRuntimeMessage<T>(request: RuntimeRequest): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    try {
      chrome.runtime.sendMessage(request, (response: RuntimeResponse<T> | undefined) => {
        const lastError = chrome.runtime.lastError;
        if (lastError) {
          reject(new RuntimeMessageError(lastError.message || `No handler answered ${request.type}.`));
          return;
        }
        if (!response || typeof response !== 'object' || typeof response.ok !== 'boolean') {
          reject(new RuntimeMessageError(`No response received for ${request.type}.`));
          return;
        }
        if (response.ok) resolve(response.data);
        else reject(new RuntimeMessageError(response.error));
      });
    } catch (error) {
      reject(new RuntimeMessageError(error instanceof Error ? error.message : String(error)));
    }
  });
}

export type RuntimeHandler = (payload: unknown, sender: chrome.runtime.MessageSender) => Promise<unknown>;

/**
 * Builds a `chrome.runtime.onMessage` listener that dispatches `{ type, payload }`
 * requests to async handlers and always answers with a `RuntimeResponse`.
 * Messages whose type has no handler are left for other listeners.
 */
export function createRuntimeRouter(handlers: Record<string, RuntimeHandler>) {
  return (message: unknown, sender: chrome.runtime.MessageSender, sendResponse: (response: RuntimeResponse<unknown>) => void): boolean => {
    if (!message || typeof message !== 'object') return false;
    const { type, payload } = message as { type?: unknown; payload?: unknown };
    if (typeof type !== 'string' || !Object.hasOwn(handlers, type)) return false;
    void handlers[type]!(payload, sender)
      .then((data) => sendResponse({ ok: true, data: data ?? null }))
      .catch((error: unknown) => sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) }));
    return true;
  };
}
