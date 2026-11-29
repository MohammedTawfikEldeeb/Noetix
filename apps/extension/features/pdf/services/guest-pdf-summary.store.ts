import { chromeStorage, type KeyValueStorage } from '../../../infrastructure/storage/chrome-storage';
import type { GuestSelectionSummary } from '../../webpage/guest/guest-page.types';

/**
 * A signed-out user's free summary of a PDF, of the document or of a selected passage. There is
 * only one free summary, so losing it (closing the panel, switching tabs) would leave the guest
 * with nothing: it is kept on this device, keyed by the file's bytes.
 */
export type GuestPdfSummary = {
  fileSha256: string;
  summary?: string;
  selectionSummaries?: GuestSelectionSummary[];
};

const STORAGE_KEY = 'noetix.guestPdfSummary.v1';

export async function readGuestPdfSummary(fileSha256: string, storage: KeyValueStorage = chromeStorage): Promise<GuestPdfSummary | null> {
  const stored = (await storage.get<Record<string, unknown>>(STORAGE_KEY))[STORAGE_KEY] as GuestPdfSummary | undefined;
  return stored?.fileSha256 === fileSha256 ? stored : null;
}

export async function saveGuestPdfSummary(
  fileSha256: string,
  change: { summary: string } | { selection: GuestSelectionSummary },
  storage: KeyValueStorage = chromeStorage,
): Promise<void> {
  const current = (await readGuestPdfSummary(fileSha256, storage)) ?? { fileSha256 };
  const next: GuestPdfSummary = 'summary' in change
    ? { ...current, summary: change.summary }
    : {
      ...current,
      selectionSummaries: [change.selection, ...(current.selectionSummaries ?? []).filter((row) => row.selected_text !== change.selection.selected_text)],
    };
  await storage.set({ [STORAGE_KEY]: next });
}
