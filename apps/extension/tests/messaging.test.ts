import { afterEach, describe, expect, it, vi } from 'vitest';
import { ContentCacheCoordinator } from '../features/content/cache/content-cache.coordinator';
import { CONTENT_CACHE_MESSAGES } from '../features/content/cache/content-cache.messages';
import { DEFAULT_CONTENT_CACHE_CONFIG } from '../features/content/cache/content-cache.constants';
import type { ContentArtifacts } from '../features/content/cache/content-cache.types';
import { readSseStream, readTextStream } from '../infrastructure/api/sse';
import {
  createRuntimeRouter,
  InvalidMessageError,
  sendRuntimeMessage,
  type RuntimeResponse,
} from '../infrastructure/messaging/runtime-messaging';
import { MemoryStorage } from './helpers/memory-storage';

const sender = {} as chrome.runtime.MessageSender;

function dispatch(router: ReturnType<typeof createRuntimeRouter>, message: unknown): Promise<RuntimeResponse<unknown>> & { handled: boolean } {
  let handled = false;
  const promise = new Promise<RuntimeResponse<unknown>>((resolve) => {
    handled = router(message, sender, resolve);
    if (!handled) resolve({ ok: false, error: 'unhandled' });
  }) as Promise<RuntimeResponse<unknown>> & { handled: boolean };
  promise.handled = handled;
  return promise;
}

describe('runtime router', () => {
  it('answers valid requests asynchronously', async () => {
    const router = createRuntimeRouter({ PING: async (payload) => ({ echo: payload }) });
    await expect(dispatch(router, { type: 'PING', payload: 42 })).resolves.toEqual({ ok: true, data: { echo: 42 } });
  });

  it('leaves unknown message types for other listeners', () => {
    const router = createRuntimeRouter({ PING: async () => null });
    expect(router({ type: 'OTHER' }, sender, () => undefined)).toBe(false);
    expect(router(null, sender, () => undefined)).toBe(false);
    expect(router({ type: 'toString' }, sender, () => undefined)).toBe(false);
  });

  it('propagates handler and validation errors to the sender', async () => {
    const router = createRuntimeRouter({
      BAD: async () => { throw new InvalidMessageError('Invalid payload.'); },
      FAIL: async () => { throw new Error('Storage unavailable'); },
    });
    await expect(dispatch(router, { type: 'BAD', payload: {} })).resolves.toEqual({ ok: false, error: 'Invalid payload.' });
    await expect(dispatch(router, { type: 'FAIL', payload: {} })).resolves.toEqual({ ok: false, error: 'Storage unavailable' });
  });

  it('serializes many concurrent cache requests through the background queue', async () => {
    const coordinator = new ContentCacheCoordinator(new MemoryStorage(), DEFAULT_CONTENT_CACHE_CONFIG, () => 1_000);
    const router = createRuntimeRouter(coordinator.handlers());
    const languages = ['en', 'ar', 'fr', 'de', 'es', 'pt', 'ja', 'ko', 'zh', 'hi'];
    const responses = await Promise.all(languages.map((language) => dispatch(router, {
      type: CONTENT_CACHE_MESSAGES.patchArtifacts,
      payload: { userId: 'u1', resourceKey: 'youtube:abcdefghijk', patches: [{ op: 'setSuggestions', language, items: [] }] },
    })));
    expect(responses.every((response) => response.ok)).toBe(true);
    const read = await dispatch(router, { type: CONTENT_CACHE_MESSAGES.read, payload: { userId: 'u1', resourceKey: 'youtube:abcdefghijk' } });
    const artifacts = (read as { data: { artifacts: { value: ContentArtifacts } } }).data.artifacts.value;
    expect(Object.keys(artifacts.suggestions).sort()).toEqual([...languages].sort());
  });
});

describe('sendRuntimeMessage', () => {
  afterEach(() => { (globalThis as { chrome?: unknown }).chrome = undefined; });

  function mockSend(respond: (callback: (response: unknown) => void) => void, lastError?: { message: string }) {
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: { lastError, sendMessage: (_message: unknown, callback: (response: unknown) => void) => respond(callback) },
    };
  }

  it('unwraps successful responses', async () => {
    mockSend((callback) => callback({ ok: true, data: { value: 1 } }));
    await expect(sendRuntimeMessage({ type: 'X', payload: null })).resolves.toEqual({ value: 1 });
  });

  it('rejects on handler errors, missing responses and runtime errors', async () => {
    mockSend((callback) => callback({ ok: false, error: 'Nope' }));
    await expect(sendRuntimeMessage({ type: 'X', payload: null })).rejects.toThrow('Nope');
    mockSend((callback) => callback(undefined));
    await expect(sendRuntimeMessage({ type: 'X', payload: null })).rejects.toThrow(/No response/);
    mockSend((callback) => callback(undefined), { message: 'Receiving end does not exist.' });
    await expect(sendRuntimeMessage({ type: 'X', payload: null })).rejects.toThrow('Receiving end does not exist.');
  });
});

function sseResponse(chunks: string[], init: ResponseInit = { status: 200 }) {
  const encoder = new TextEncoder();
  return new Response(new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  }), init);
}

describe('SSE reader', () => {
  it('handles frames split across network chunks', async () => {
    const events: unknown[] = [];
    await readSseStream(sseResponse(['data: {"type":"stage","mess', 'age":"Loading"}\n\ndata: {"type":"chunk"}\n', '\n']), (event) => { events.push(event); });
    expect(events).toEqual([{ type: 'stage', message: 'Loading' }, { type: 'chunk' }]);
  });

  it('collects delta text and the done event', async () => {
    const onDone = vi.fn();
    const text = await readTextStream(sseResponse(['data: {"type":"delta","text":"Hel"}\n\n', 'data: {"type":"delta","text":"lo "}\n\ndata: {"type":"done","conversation_id":"c1"}\n\n']), () => undefined, { onDone });
    expect(text).toBe('Hello');
    expect(onDone).toHaveBeenCalledWith({ type: 'done', conversation_id: 'c1' });
  });

  it('throws on error events and non-2xx responses', async () => {
    await expect(readSseStream(sseResponse(['data: {"type":"error","message":"LLM down"}\n\n']), () => undefined)).rejects.toThrow('LLM down');
    const failed = new Response(JSON.stringify({ detail: 'Video is not in your library.' }), { status: 404 });
    await expect(readSseStream(failed, () => undefined)).rejects.toMatchObject({ message: 'Video is not in your library.', status: 404 });
  });
});
