/** Error raised for a non-success backend response, carrying the HTTP status. */
export class ApiRequestError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

type ApiErrorBody = { detail?: unknown; error?: { message?: unknown; code?: unknown } };

/** Extracts the backend's error message (`detail` or `error.message`) from a response. */
export async function readApiError(response: Response, fallback: string): Promise<ApiRequestError> {
  const body = await response.json().catch(() => null) as ApiErrorBody | null;
  const detail = typeof body?.detail === 'string' ? body.detail : undefined;
  const message = typeof body?.error?.message === 'string' ? body.error.message : undefined;
  return new ApiRequestError(detail || message || `${fallback} (${response.status}).`, response.status);
}

/** Parses a JSON body, throwing the backend error for non-2xx responses. */
export async function readJson<T>(response: Response, fallback: string): Promise<T> {
  if (!response.ok) throw await readApiError(response, fallback);
  return await response.json() as T;
}

/** Asserts a success status for endpoints without a body (e.g. 204 deletes). */
export async function ensureOk(response: Response, fallback: string): Promise<void> {
  if (!response.ok) throw await readApiError(response, fallback);
}
