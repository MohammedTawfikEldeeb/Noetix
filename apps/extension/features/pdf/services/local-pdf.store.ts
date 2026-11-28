import { MAX_PDF_BYTES, PdfReadError } from './pdf-access';

const DB_NAME = 'noetix-local-pdfs';
const DB_VERSION = 1;
const META_STORE = 'metadata';
const BLOB_STORE = 'blobs';
const PDF_HEADER_SCAN_BYTES = 1024;

export type StoredPdfMeta = {
  id: string;
  fileName: string;
  sizeBytes: number;
  pageCount: number | null;
  addedAt: number;
  lastOpenedAt: number;
};

export interface LocalPdfStorageDriver {
  put(meta: StoredPdfMeta, bytes: ArrayBuffer): Promise<void>;
  putMeta?(meta: StoredPdfMeta): Promise<void>;
  getMeta(id: string): Promise<StoredPdfMeta | null>;
  getBytes(id: string): Promise<ArrayBuffer | null>;
  listMeta(): Promise<StoredPdfMeta[]>;
  delete(id: string): Promise<void>;
}

async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function isQuotaError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const { name } = error as { name?: string };
  return name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED';
}

function cleanFileName(name: string): string {
  return name.trim() || 'document.pdf';
}

function hasPdfSignature(bytes: ArrayBuffer): boolean {
  const headLength = Math.min(bytes.byteLength, PDF_HEADER_SCAN_BYTES);
  const head = new TextDecoder('latin1').decode(new Uint8Array(bytes, 0, headLength));
  return head.includes('%PDF-');
}

function idbRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed.'));
  });
}

function idbTransactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed.'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted.'));
  });
}

function openLocalPdfDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new PdfReadError('Local PDF storage is unavailable in this environment.'));
  }
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(META_STORE)) db.createObjectStore(META_STORE, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(BLOB_STORE)) db.createObjectStore(BLOB_STORE, { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Could not open local PDF storage.'));
  });
}

export function createIndexedDbLocalPdfDriver(): LocalPdfStorageDriver {
  let dbPromise: Promise<IDBDatabase> | null = null;
  const getDb = () => {
    if (!dbPromise) {
      dbPromise = openLocalPdfDb().catch((error) => {
        dbPromise = null;
        throw error;
      });
    }
    return dbPromise;
  };

  return {
    async put(meta, bytes) {
      const db = await getDb();
      const tx = db.transaction([META_STORE, BLOB_STORE], 'readwrite');
      tx.objectStore(META_STORE).put(meta);
      tx.objectStore(BLOB_STORE).put({ id: meta.id, blob: new Blob([bytes], { type: 'application/pdf' }) });
      await idbTransactionDone(tx);
    },
    async putMeta(meta) {
      const db = await getDb();
      const tx = db.transaction(META_STORE, 'readwrite');
      tx.objectStore(META_STORE).put(meta);
      await idbTransactionDone(tx);
    },
    async getMeta(id) {
      const db = await getDb();
      const tx = db.transaction(META_STORE, 'readonly');
      const result = await idbRequest(tx.objectStore(META_STORE).get(id));
      return (result as StoredPdfMeta | undefined) ?? null;
    },
    async getBytes(id) {
      const db = await getDb();
      const tx = db.transaction(BLOB_STORE, 'readonly');
      const record = (await idbRequest(tx.objectStore(BLOB_STORE).get(id))) as { id: string; blob?: Blob | ArrayBuffer } | undefined;
      if (!record?.blob) return null;
      if (record.blob instanceof ArrayBuffer) return record.blob;
      return record.blob.arrayBuffer();
    },
    async listMeta() {
      const db = await getDb();
      const tx = db.transaction(META_STORE, 'readonly');
      const rows = (await idbRequest(tx.objectStore(META_STORE).getAll())) as StoredPdfMeta[];
      return rows ?? [];
    },
    async delete(id) {
      const db = await getDb();
      const tx = db.transaction([META_STORE, BLOB_STORE], 'readwrite');
      tx.objectStore(META_STORE).delete(id);
      tx.objectStore(BLOB_STORE).delete(id);
      await idbTransactionDone(tx);
    },
  };
}

/** In-memory driver for unit tests. */
export function createMemoryLocalPdfDriver(): LocalPdfStorageDriver {
  const metas = new Map<string, StoredPdfMeta>();
  const blobs = new Map<string, ArrayBuffer>();

  return {
    async put(meta, bytes) {
      metas.set(meta.id, { ...meta });
      blobs.set(meta.id, bytes.slice(0));
    },
    async getMeta(id) {
      const found = metas.get(id);
      return found ? { ...found } : null;
    },
    async getBytes(id) {
      const found = blobs.get(id);
      return found ? found.slice(0) : null;
    },
    async listMeta() {
      return [...metas.values()].map((item) => ({ ...item }));
    },
    async delete(id) {
      metas.delete(id);
      blobs.delete(id);
    },
  };
}

export type LocalPdfInput = File | { name: string; bytes: ArrayBuffer };

export function createLocalPdfStore(driver: LocalPdfStorageDriver) {
  async function saveLocalPdf(input: LocalPdfInput): Promise<StoredPdfMeta> {
    const fileName = cleanFileName(input.name);
    const bytes = 'arrayBuffer' in input ? await input.arrayBuffer() : input.bytes;
    if (!bytes.byteLength) {
      throw new PdfReadError('This file is empty.');
    }
    if (bytes.byteLength > MAX_PDF_BYTES) {
      throw new PdfReadError('This PDF is larger than 150 MB.');
    }
    if (!hasPdfSignature(bytes)) {
      throw new PdfReadError('This file does not appear to be a valid PDF.');
    }

    const id = await sha256Hex(bytes);
    const now = Date.now();
    const existing = await driver.getMeta(id);
    const meta: StoredPdfMeta = existing
      ? { ...existing, fileName, sizeBytes: bytes.byteLength, lastOpenedAt: now }
      : { id, fileName, sizeBytes: bytes.byteLength, pageCount: null, addedAt: now, lastOpenedAt: now };

    try {
      await driver.put(meta, bytes);
    } catch (error) {
      if (isQuotaError(error)) {
        throw new PdfReadError('Not enough browser storage space for this PDF. Remove older uploaded PDFs to free space.');
      }
      throw error;
    }
    return meta;
  }

  async function readLocalPdfBytes(id: string): Promise<ArrayBuffer | null> {
    return driver.getBytes(id);
  }

  async function getLocalPdfMeta(id: string): Promise<StoredPdfMeta | null> {
    return driver.getMeta(id);
  }

  async function listLocalPdfs(): Promise<StoredPdfMeta[]> {
    const items = await driver.listMeta();
    return [...items].sort((a, b) => b.lastOpenedAt - a.lastOpenedAt || b.addedAt - a.addedAt);
  }

  async function touchLocalPdf(id: string, patch?: { pageCount?: number }): Promise<void> {
    const existing = await driver.getMeta(id);
    if (!existing) return;
    const updated: StoredPdfMeta = {
      ...existing,
      lastOpenedAt: Date.now(),
      pageCount: patch?.pageCount ?? existing.pageCount,
    };
    if (driver.putMeta) {
      await driver.putMeta(updated);
      return;
    }
    const bytes = await driver.getBytes(id);
    if (!bytes) return;
    await driver.put(updated, bytes);
  }

  async function deleteLocalPdf(id: string): Promise<void> {
    await driver.delete(id);
  }

  return {
    saveLocalPdf,
    readLocalPdfBytes,
    getLocalPdfMeta,
    listLocalPdfs,
    touchLocalPdf,
    deleteLocalPdf,
  };
}

let defaultStore: ReturnType<typeof createLocalPdfStore> | null = null;
const getDefaultStore = () => {
  if (!defaultStore) defaultStore = createLocalPdfStore(createIndexedDbLocalPdfDriver());
  return defaultStore;
};

export const saveLocalPdf = (input: LocalPdfInput) => getDefaultStore().saveLocalPdf(input);
export const readLocalPdfBytes = (id: string) => getDefaultStore().readLocalPdfBytes(id);
export const getLocalPdfMeta = (id: string) => getDefaultStore().getLocalPdfMeta(id);
export const listLocalPdfs = () => getDefaultStore().listLocalPdfs();
export const touchLocalPdf = (id: string, patch?: { pageCount?: number }) => getDefaultStore().touchLocalPdf(id, patch);
export const deleteLocalPdf = (id: string) => getDefaultStore().deleteLocalPdf(id);
