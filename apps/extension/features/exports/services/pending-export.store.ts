import { chromeStorage } from '../../../infrastructure/storage/chrome-storage';
import { EXPORT_DESTINATIONS, type ExportDestination, type ExportScope } from './markdown-export';

/**
 * An export the user left to connect Notion. When they come back the export
 * dialog reopens with these choices on the same page, so the final click is a
 * real user gesture (required to open Obsidian/Notion windows).
 */
export type PendingExportIntent = { url: string; destination: ExportDestination; scope: ExportScope; name?: string };

const KEY = 'pendingExportIntent';
const SCOPES: readonly ExportScope[] = ['summary', 'transcript', 'notes', 'highlights', 'all'];
/** An intent not resumed within this time is discarded. */
const MAX_AGE_MS = 30 * 60 * 1000;

export async function savePendingExport(intent: PendingExportIntent): Promise<void> {
  await chromeStorage.set({ [KEY]: { ...intent, savedAt: Date.now() } });
}

/**
 * Returns and removes the pending export when it belongs to `url`. Intents for
 * other pages are left in place (until they expire), so an export started on
 * one page never reopens on another.
 */
export async function takePendingExport(url: string | undefined): Promise<PendingExportIntent | null> {
  const raw = (await chromeStorage.get<Record<string, unknown>>(KEY))[KEY] as Record<string, unknown> | undefined;
  if (!raw) return null;
  const savedAt = typeof raw.savedAt === 'number' ? raw.savedAt : 0;
  const destination = raw.destination as ExportDestination;
  const scope = raw.scope as ExportScope;
  const valid = typeof raw.url === 'string' && EXPORT_DESTINATIONS.includes(destination) && SCOPES.includes(scope);
  if (!valid || Date.now() - savedAt > MAX_AGE_MS) {
    await chromeStorage.remove(KEY);
    return null;
  }
  if (!url || raw.url !== url) return null;
  await chromeStorage.remove(KEY);
  return { url: raw.url as string, destination, scope, name: typeof raw.name === 'string' ? raw.name : undefined };
}
