import { useCallback, useEffect, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import { LanguagePicker } from '../../../shared/components/LanguagePicker';
import { formatDate, formatNumber, t } from '../../../shared/i18n';
import { LogoMark, Wordmark } from '../../../shared/ui/Logo';
import { IconArrowRight, IconPanel, IconTrash, IconUpload, PdfMark } from '../../../shared/ui/icons';
import { ErrorNote } from '../../../shared/ui/ui';
import { uploadedPdfUrl } from '../../../shared/utils/url';
import { deleteLocalPdf, listLocalPdfs, saveLocalPdf, type StoredPdfMeta } from '../services/local-pdf.store';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb >= 10 ? Math.round(mb) : mb.toFixed(1)} MB`;
}

/**
 * Home view for `reader.html` when no PDF is open: web app upload hub + local IndexedDB library.
 */
export function PdfUploadView({
  onOpenPdf,
  onOpenPanel,
}: {
  onOpenPdf: (src: string) => void;
  onOpenPanel: () => void;
}) {
  const [library, setLibrary] = useState<StoredPdfMeta[]>([]);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);

  const refreshLibrary = useCallback(async () => {
    try {
      setLibrary(await listLocalPdfs());
    } catch {
      /* IndexedDB unavailability surfaces on upload. */
    }
  }, []);

  useEffect(() => {
    window.document.title = t('Noetix PDF Reader');
    void refreshLibrary();
  }, [refreshLibrary]);

  async function handleFiles(fileList: FileList | File[]) {
    const files = Array.from(fileList);
    if (!files.length || busy) return;
    setError(null);
    setBusy(true);
    onOpenPanel();

    const saved: StoredPdfMeta[] = [];
    const failures: string[] = [];
    for (const file of files) {
      try {
        saved.push(await saveLocalPdf(file));
      } catch (failure) {
        const reason = failure instanceof Error ? failure.message : t('Could not read this file.');
        failures.push(`${file.name}: ${reason}`);
      }
    }

    await refreshLibrary();
    setBusy(false);

    if (saved.length > 0) {
      const first = saved[0]!;
      onOpenPdf(uploadedPdfUrl(first.id, first.fileName));
      return;
    }
    if (failures.length > 0) {
      setError(new Error(failures[0]!));
    }
  }

  function onFileInputChange(event: ChangeEvent<HTMLInputElement>) {
    const files = event.target.files;
    if (files?.length) void handleFiles(files);
    event.target.value = '';
  }

  function onDragEnter(event: DragEvent) {
    event.preventDefault();
    dragDepth.current += 1;
    setDragging(true);
  }

  function onDragOver(event: DragEvent) {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  }

  function onDragLeave(event: DragEvent) {
    event.preventDefault();
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragging(false);
  }

  function onDrop(event: DragEvent) {
    event.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    if (event.dataTransfer.files?.length) void handleFiles(event.dataTransfer.files);
  }

  async function removePdf(id: string) {
    setLibrary((rows) => rows.filter((row) => row.id !== id));
    try {
      await deleteLocalPdf(id);
    } catch {
      void refreshLibrary();
    }
  }

  return (
    <main className="main glow-tr-bl" style={{ minHeight: '100vh' }}>
      <div className="page">
        <div className="row" style={{ alignItems: 'center', justifyContent: 'space-between' }}>
          <span className="ext-brand">
            <LogoMark size={28} />
            <Wordmark />
          </span>
          <div className="row" style={{ gap: 10 }}>
            <LanguagePicker compact />
            <button type="button" className="btn sm" onClick={onOpenPanel}>
              <IconPanel size={15} />
              {t('Side panel')}
            </button>
          </div>
        </div>

        <div>
          <h1 className="page-title">
            {t('Study a PDF')}
            <span className="dot">.</span>
          </h1>
          <p className="page-lede" style={{ marginTop: 12 }}>
            {t('Read it here, highlight, ask about any passage, and get a summary of the whole thing.')}
          </p>
        </div>

        <ErrorNote error={error} />

        <div
          className={`dropzone${dragging ? ' over' : ''}`}
          role="button"
          tabIndex={0}
          aria-label={t('Choose a file')}
          onClick={() => inputRef.current?.click()}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              inputRef.current?.click();
            }
          }}
          onDragEnter={onDragEnter}
          onDragOver={onDragOver}
          onDragLeave={onDragLeave}
          onDrop={onDrop}
        >
          <input ref={inputRef} type="file" accept="application/pdf,.pdf" multiple hidden onChange={onFileInputChange} />
          <PdfMark size={46} />
          <h3>{dragging ? t('Drop a PDF here') : busy ? t('Opening the file…') : t('Drop a PDF here')}</h3>
          <p>{t('Up to 150 MB and 2,000 pages')}</p>
          <button
            type="button"
            className="btn primary lg"
            disabled={busy}
            onClick={(event) => {
              event.stopPropagation();
              inputRef.current?.click();
            }}
          >
            <IconUpload size={18} />
            {busy ? t('Opening…') : t('Choose a file')}
          </button>
        </div>

        {library.length > 0 && (
          <section className="stack" style={{ gap: 12 }}>
            <div className="row" style={{ justifyContent: 'space-between', alignItems: 'baseline' }}>
              <h2 style={{ margin: 0, fontFamily: 'var(--display)', fontSize: 20 }}>{t('Recent PDFs')}</h2>
              <small style={{ color: 'var(--muted-2)' }}>
                {t('{n} files', { n: formatNumber(library.length) })}
              </small>
            </div>
            <div className="grid-auto">
              {library.map((item) => (
                <div key={item.id} className="pick-row" style={{ gap: 10 }}>
                  <button
                    type="button"
                    style={{
                      flex: 1,
                      minWidth: 0,
                      display: 'flex',
                      alignItems: 'center',
                      gap: 10,
                      border: 0,
                      background: 'transparent',
                      textAlign: 'start',
                      padding: 0,
                    }}
                    onClick={() => {
                      onOpenPanel();
                      onOpenPdf(uploadedPdfUrl(item.id, item.fileName));
                    }}
                  >
                    <PdfMark size={20} />
                    <span className="t" style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                      <b style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.fileName}</b>
                      <small style={{ color: 'var(--muted-2)' }}>
                        {item.pageCount ? `${formatNumber(item.pageCount)} ${t('pages')} · ` : ''}
                        {formatBytes(item.sizeBytes)} · {formatDate(item.lastOpenedAt, { month: 'short', day: 'numeric' })}
                      </small>
                    </span>
                    <IconArrowRight size={15} style={{ color: 'var(--muted-2)' }} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn sm"
                    aria-label={t('Delete')}
                    title={t('Delete')}
                    onClick={() => void removePdf(item.id)}
                  >
                    <IconTrash size={14} />
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </main>
  );
}
