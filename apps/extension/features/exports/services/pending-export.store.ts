import { chromeStorage } from '../../../infrastructure/storage/chrome-storage';
import type { ExportContentType, ExportDestination } from './markdown-export';

/** An export the user started while signed out, resumed after sign-in. */
export type PendingExportIntent = { destination: ExportDestination; contentType: ExportContentType };

const KEY = 'pendingExportIntent';

export async function savePendingExport(intent: PendingExportIntent): Promise<void> {
  await chromeStorage.set({ [KEY]: intent });
}

/** Returns and removes the pending export, if it is valid. */
export async function takePendingExport(): Promise<PendingExportIntent | null> {
  const intent = (await chromeStorage.get<Record<string, unknown>>(KEY))[KEY] as PendingExportIntent | undefined;
  if (!intent || !['obsidian', 'notion'].includes(intent.destination) || !['summary', 'transcript'].includes(intent.contentType)) return null;
  await chromeStorage.remove(KEY);
  return intent;
}
