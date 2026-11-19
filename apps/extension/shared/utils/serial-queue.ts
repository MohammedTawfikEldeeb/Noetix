/**
 * Runs async tasks one at a time, in submission order. A failed task does not
 * block the ones after it.
 *
 * Scope: one JavaScript context only. It coordinates writers inside the
 * background service worker, which is why shared stores accept mutations only
 * there. It is in-memory: if Chrome stops the worker, pending tasks are lost
 * with it, so each task must leave storage consistent on its own.
 */
export function createSerialQueue() {
  let tail: Promise<unknown> = Promise.resolve();
  return function run<T>(task: () => Promise<T>): Promise<T> {
    const result = tail.then(task, task);
    tail = result.then(() => undefined, () => undefined);
    return result;
  };
}
