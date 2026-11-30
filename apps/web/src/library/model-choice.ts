/**
 * The AI model picked in the library, kept in this browser and sent with each AI request, as
 * the extension does. "auto" sends nothing, so the plan's default runs. The API checks the
 * plan on every request, whatever arrives.
 */
export const MODEL_HEADER = 'X-Noetix-Model';
const KEY = 'noetix.web.selectedModel.v1';
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,63}$/;

type Store = Pick<Storage, 'getItem' | 'setItem'>;

export function readModelChoice(store?: Store): string {
  try {
    const value = (store ?? window.localStorage).getItem(KEY);
    return value && MODEL_ID.test(value) ? value : 'auto';
  } catch {
    return 'auto';
  }
}

export function writeModelChoice(model: string, store?: Store): void {
  try {
    (store ?? window.localStorage).setItem(KEY, model);
  } catch {
    // Storage is blocked: the choice cannot be kept, and requests use the plan default.
  }
}

export function modelHeaders(store?: Store): Record<string, string> {
  const model = readModelChoice(store);
  return model === 'auto' ? {} : { [MODEL_HEADER]: model };
}
