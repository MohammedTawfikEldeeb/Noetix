const DB_NAME = 'noetix-web-pdfs';
const DB_VERSION = 1;
const META_STORE = 'metadata';
const BLOB_STORE = 'blobs';
const PDF_HEADER_SCAN_BYTES = 1024;

export const MAX_PDF_BYTES = 150 * 1024 * 1024;

export interface WebPdfMeta {
  id: string;
  fileName: string;
  sizeBytes: number;
  addedAt: number;
  lastOpenedAt: number;
}

export interface SavedWebPdf {
  id: string;
  fileName: string;
  sizeBytes: number;
  bytes: ArrayBuffer;
}

async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function hasPdfSignature(bytes: ArrayBuffer): boolean {
  const headLength = Math.min(bytes.byteLength, PDF_HEADER_SCAN_BYTES);
  const head = new TextDecoder('latin1').decode(new Uint8Array(bytes, 0, headLength));
  return head.includes('%PDF-');
}

function isQuotaError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const { name } = error as { name?: string };
  return name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED';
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

function openDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('Browser storage is unavailable in this environment.'));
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

let dbPromise: Promise<IDBDatabase> | null = null;
function getDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = openDb().catch((error) => {
      dbPromise = null;
      throw error;
    });
  }
  return dbPromise;
}

export async function saveWebPdf(file: File): Promise<SavedWebPdf> {
  const bytes = await file.arrayBuffer();
  if (!bytes.byteLength) {
    throw new Error('This file is empty.');
  }
  if (bytes.byteLength > MAX_PDF_BYTES) {
    throw new Error('This PDF is larger than 150 MB.');
  }
  if (!hasPdfSignature(bytes)) {
    throw new Error('This file does not appear to be a valid PDF.');
  }

  const id = await sha256Hex(bytes);
  const fileName = file.name.trim() || 'document.pdf';
  const db = await getDb();

  const existingTx = db.transaction(META_STORE, 'readonly');
  const existing = (await idbRequest(existingTx.objectStore(META_STORE).get(id))) as WebPdfMeta | undefined;
  const now = Date.now();
  const meta: WebPdfMeta = existing
    ? { ...existing, fileName, sizeBytes: bytes.byteLength, lastOpenedAt: now }
    : { id, fileName, sizeBytes: bytes.byteLength, addedAt: now, lastOpenedAt: now };

  try {
    const tx = db.transaction([META_STORE, BLOB_STORE], 'readwrite');
    tx.objectStore(META_STORE).put(meta);
    tx.objectStore(BLOB_STORE).put({ id, blob: new Blob([bytes], { type: 'application/pdf' }) });
    await idbTransactionDone(tx);
  } catch (error) {
    if (isQuotaError(error)) {
      throw new Error('Not enough browser storage space for this PDF.');
    }
    throw error;
  }

  return { id, fileName, sizeBytes: bytes.byteLength, bytes };
}

export async function saveWebPdfBytes(id: string, fileName: string, bytes: ArrayBuffer): Promise<void> {
  if (!bytes.byteLength || bytes.byteLength > MAX_PDF_BYTES) return;
  try {
    const db = await getDb();
    const now = Date.now();
    const meta: WebPdfMeta = {
      id,
      fileName: fileName.trim() || 'document.pdf',
      sizeBytes: bytes.byteLength,
      addedAt: now,
      lastOpenedAt: now,
    };
    const tx = db.transaction([META_STORE, BLOB_STORE], 'readwrite');
    tx.objectStore(META_STORE).put(meta);
    tx.objectStore(BLOB_STORE).put({ id, blob: new Blob([bytes], { type: 'application/pdf' }) });
    await idbTransactionDone(tx);
  } catch {
    // Caching downloaded R2 bytes into IndexedDB is best-effort.
  }
}

export async function readWebPdfBytes(id: string): Promise<ArrayBuffer | null> {
  try {
    const db = await getDb();
    const tx = db.transaction(BLOB_STORE, 'readonly');
    const record = (await idbRequest(tx.objectStore(BLOB_STORE).get(id))) as { id: string; blob?: Blob | ArrayBuffer } | undefined;
    if (!record?.blob) return null;
    if (record.blob instanceof ArrayBuffer) return record.blob;
    return record.blob.arrayBuffer();
  } catch {
    return null;
  }
}

export async function hasWebPdf(id: string): Promise<boolean> {
  try {
    const db = await getDb();
    const tx = db.transaction(META_STORE, 'readonly');
    const record = await idbRequest(tx.objectStore(META_STORE).get(id));
    return Boolean(record);
  } catch {
    return false;
  }
}

export async function deleteWebPdf(id: string): Promise<void> {
  try {
    const db = await getDb();
    const tx = db.transaction([META_STORE, BLOB_STORE], 'readwrite');
    tx.objectStore(META_STORE).delete(id);
    tx.objectStore(BLOB_STORE).delete(id);
    await idbTransactionDone(tx);
  } catch {
    /* Ignore missing or unavailable IndexedDB on delete. */
  }
}
