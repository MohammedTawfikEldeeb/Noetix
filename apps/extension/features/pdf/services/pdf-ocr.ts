/**
 * Reads a PDF's scanned pages through the server, a few at a time. Every page read is kept on
 * this device, so stopping halfway or reopening the file never spends the same page twice.
 */

const CONCURRENCY = 4;
const KEY = 'noetix.ocr';
const KEPT_FILES = 10;

type Cache = { sha: string; pages: Record<number, string> }[];

async function readCache(): Promise<Cache> {
  const stored = await chrome.storage.local.get(KEY).catch(() => ({}));
  return ((stored as Record<string, unknown>)[KEY] as Cache | undefined) ?? [];
}

export async function cachedScans(sha: string): Promise<Record<number, string>> {
  return (await readCache()).find((entry) => entry.sha === sha)?.pages ?? {};
}

async function storeScans(sha: string, pages: Record<number, string>): Promise<void> {
  const others = (await readCache()).filter((entry) => entry.sha !== sha);
  // A full store only means a page may be read again, so it is not an error.
  await chrome.storage.local.set({ [KEY]: [{ sha, pages }, ...others].slice(0, KEPT_FILES) }).catch(() => undefined);
}

/** The file's pages with the read scans put in their place. */
export function mergeScans(pages: readonly string[], scans: Record<number, string>): string[] {
  return pages.map((text, index) => scans[index + 1] || text);
}

/**
 * Reads `numbers` that are not cached yet. Stops at the first failure and reports it, keeping
 * everything read until then.
 */
export async function readScans(input: {
  sha: string;
  numbers: readonly number[];
  render: (pageNumber: number) => Promise<string>;
  read: (image: string) => Promise<string>;
  onProgress: (done: number, total: number) => void;
  cancelled: () => boolean;
}): Promise<{ scans: Record<number, string>; error: unknown }> {
  const scans = { ...(await cachedScans(input.sha)) };
  const queue = input.numbers.filter((number) => scans[number] === undefined);
  let done = input.numbers.length - queue.length;
  let error: unknown = null;
  let saving = Promise.resolve();
  input.onProgress(done, input.numbers.length);
  const worker = async () => {
    for (let number = queue.shift(); number !== undefined && !error && !input.cancelled(); number = queue.shift()) {
      try {
        scans[number] = await input.read(await input.render(number));
        saving = saving.then(() => storeScans(input.sha, { ...scans }));
        input.onProgress(++done, input.numbers.length);
      } catch (failure) {
        error = failure;
      }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  await saving;
  return { scans, error };
}
