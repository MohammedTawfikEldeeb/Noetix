import { ApiRequestError, billingStatusForCode, readApiError, readRefusedQuota } from './api-errors';
import { isModelRejection, publishModelRejected, publishUsageFrom } from './usage-events';

/** A parsed `data:` frame from a backend Server-Sent Events stream. */
export type SseEvent = { type: string } & Record<string, unknown>;

/**
 * Reads a backend SSE response frame by frame and hands each JSON event to
 * `onEvent`. Throws the backend error for non-2xx responses, and stops at the
 * first `{"type":"error"}` event by throwing its message.
 *
 * `onEvent` may be async; frames are processed strictly in order.
 */
export async function readSseStream(
  response: Response,
  onEvent: (event: SseEvent) => void | Promise<void>,
  fallbackError = 'Request failed',
): Promise<void> {
  if (!response.ok || !response.body) {
    if (!response.ok) throw await readApiError(response, fallbackError);
    throw new Error('The response stream is unavailable.');
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const handleFrame = async (frame: string) => {
    const line = frame.split('\n').find((part) => part.startsWith('data: '));
    if (!line) return;
    const event = JSON.parse(line.slice(6)) as SseEvent;
    if (event.type === 'error') {
      const message = typeof event.message === 'string' ? event.message
        : typeof event.code === 'string' ? event.code : `${fallbackError}.`;
      // Plan and allowance refusals keep their status and code, as they would over plain HTTP.
      const status = billingStatusForCode(event.code);
      if (isModelRejection(event.code)) publishModelRejected();
      if (status) {
        throw new ApiRequestError(message, status, event.code as string, typeof event.required_plan === 'string' ? event.required_plan : undefined, readRefusedQuota(event));
      }
      // A video without captions is a final answer, so callers need to tell it from a failure.
      if (event.code === 'TRANSCRIPT_UNAVAILABLE') throw new ApiRequestError(message, 404, event.code);
      throw new Error(message);
    }
    publishUsageFrom(event);
    await onEvent(event);
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const frames = buffer.split('\n\n');
    buffer = frames.pop() ?? '';
    for (const frame of frames) await handleFrame(frame);
  }
  buffer += decoder.decode();
  if (buffer.trim()) await handleFrame(buffer);
}

/**
 * Streams `delta` text events, returning the concatenated, trimmed text.
 * Used by summary and chat endpoints that share the `delta`/`done` protocol.
 */
export async function readTextStream(
  response: Response,
  onDelta: (text: string) => void,
  options: { onDone?: (event: SseEvent) => void; fallbackError?: string } = {},
): Promise<string> {
  let text = '';
  await readSseStream(response, (event) => {
    if (event.type === 'delta' && typeof event.text === 'string' && event.text) {
      text += event.text;
      onDelta(event.text);
    } else if (event.type === 'done') {
      options.onDone?.(event);
    }
  }, options.fallbackError);
  return text.trim();
}
