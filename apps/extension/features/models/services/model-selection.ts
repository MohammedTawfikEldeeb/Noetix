import { chromeStorage } from '../../../infrastructure/storage/chrome-storage';
import { AUTO_MODEL } from '../utils/model-options';

/**
 * The model the user picked, kept on this device and sent with each AI request.
 * It is deliberately not a server preference: what is selected is exactly what runs,
 * switching costs no network call, and the backend still validates it per request.
 */

const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,63}$/;

export const selectedModelKey = (userId: string) => `noetix.selectedModel.v1.${encodeURIComponent(userId)}`;

export const parseSelectedModel = (value: unknown): string =>
  typeof value === 'string' && MODEL_ID.test(value) ? value : AUTO_MODEL;

export async function readSelectedModel(userId: string): Promise<string> {
  const key = selectedModelKey(userId);
  try {
    return parseSelectedModel((await chromeStorage.get<Record<string, unknown>>(key))[key]);
  } catch {
    return AUTO_MODEL;
  }
}

export async function writeSelectedModel(userId: string, model: string): Promise<void> {
  await chromeStorage.set({ [selectedModelKey(userId)]: parseSelectedModel(model) });
}

/** Notifies when the choice changes in any panel of this browser. */
export function subscribeToSelectedModel(userId: string, onChange: (model: string) => void): () => void {
  const key = selectedModelKey(userId);
  const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area === 'local' && key in changes) onChange(parseSelectedModel(changes[key]?.newValue));
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}
