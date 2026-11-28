import { describe, expect, it } from 'vitest';
import { createLocalPdfStore, createMemoryLocalPdfDriver } from '../features/pdf/services/local-pdf.store';
import { MAX_PDF_BYTES, PdfReadError } from '../features/pdf/services/pdf-access';

function pdfBytes(body = 'Hello Noetix'): ArrayBuffer {
  return new TextEncoder().encode(`%PDF-1.7\n% ${body}\n%%EOF`).buffer;
}

describe('local PDF store', () => {
  it('saves valid PDF bytes keyed by SHA-256 and reads them back', async () => {
    const store = createLocalPdfStore(createMemoryLocalPdfDriver());
    const bytes = pdfBytes('Sample document');
    const meta = await store.saveLocalPdf({ name: 'Chapter 1.pdf', bytes });

    expect(meta.id).toMatch(/^[0-9a-f]{64}$/);
    expect(meta.fileName).toBe('Chapter 1.pdf');
    expect(meta.sizeBytes).toBe(bytes.byteLength);
    expect(meta.pageCount).toBeNull();

    const stored = await store.readLocalPdfBytes(meta.id);
    expect(stored?.byteLength).toBe(bytes.byteLength);
    expect(await store.getLocalPdfMeta(meta.id)).toEqual(meta);
  });

  it('deduplicates identical PDFs while preserving addedAt and pageCount', async () => {
    const store = createLocalPdfStore(createMemoryLocalPdfDriver());
    const bytes = pdfBytes('Same bytes');
    const first = await store.saveLocalPdf({ name: 'first-name.pdf', bytes });
    await store.touchLocalPdf(first.id, { pageCount: 28 });

    const second = await store.saveLocalPdf({ name: 'renamed.pdf', bytes });
    expect(second.id).toBe(first.id);
    expect(second.addedAt).toBe(first.addedAt);
    expect(second.pageCount).toBe(28);
    expect(second.fileName).toBe('renamed.pdf');

    const all = await store.listLocalPdfs();
    expect(all).toHaveLength(1);
    expect(all[0]?.fileName).toBe('renamed.pdf');
  });

  it('rejects empty, non-PDF, and oversized files', async () => {
    const store = createLocalPdfStore(createMemoryLocalPdfDriver());

    await expect(store.saveLocalPdf({ name: 'empty.pdf', bytes: new ArrayBuffer(0) })).rejects.toThrow(PdfReadError);
    await expect(
      store.saveLocalPdf({ name: 'fake.pdf', bytes: new TextEncoder().encode('<html>not a pdf</html>').buffer }),
    ).rejects.toThrow('valid PDF');
    await expect(
      store.saveLocalPdf({ name: 'huge.pdf', bytes: { byteLength: MAX_PDF_BYTES + 1 } as ArrayBuffer }),
    ).rejects.toThrow('150 MB');
  });

  it('orders recent PDFs by lastOpenedAt and deletes both metadata and bytes', async () => {
    const driver = createMemoryLocalPdfDriver();
    const store = createLocalPdfStore(driver);

    const a = await store.saveLocalPdf({ name: 'A.pdf', bytes: pdfBytes('Doc A') });
    await driver.put({ ...a, lastOpenedAt: 1000 }, pdfBytes('Doc A'));
    const b = await store.saveLocalPdf({ name: 'B.pdf', bytes: pdfBytes('Doc B') });
    await driver.put({ ...b, lastOpenedAt: 2000 }, pdfBytes('Doc B'));

    expect((await store.listLocalPdfs()).map((item) => item.fileName)).toEqual(['B.pdf', 'A.pdf']);

    await store.touchLocalPdf(a.id, { pageCount: 12 });
    const listed = await store.listLocalPdfs();
    expect(listed[0]?.id).toBe(a.id);
    expect(listed[0]?.pageCount).toBe(12);

    await store.deleteLocalPdf(a.id);
    expect(await store.getLocalPdfMeta(a.id)).toBeNull();
    expect(await store.readLocalPdfBytes(a.id)).toBeNull();
    expect((await store.listLocalPdfs()).map((item) => item.id)).toEqual([b.id]);
  });
});
