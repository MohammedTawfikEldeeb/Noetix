import { useCallback, useEffect, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import { ArrowUpRight, BookOpen, FileText, FileUp, Highlighter, MessageCircle, PanelRight, Sparkles, StickyNote, Trash2 } from 'lucide-react';
import brandWordmark from '../../../../../assets/fullword_notix_withoutbackground.png';
import { uploadedPdfUrl } from '../../../shared/utils/url';
import { deleteLocalPdf, listLocalPdfs, saveLocalPdf, type StoredPdfMeta } from '../services/local-pdf.store';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb >= 10 ? Math.round(mb) : mb.toFixed(1)} MB`;
}

function formatOpenedTime(timestamp: number): string {
  const diffMs = Math.max(0, Date.now() - timestamp);
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(timestamp).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/**
 * Home view for `reader.html` when no PDF is open: lets the user upload one or multiple
 * PDFs directly from their computer without Chrome's `file://` permission friction, and
 * reopen previously uploaded PDFs stored locally in IndexedDB.
 */
export function PdfUploadView({ onOpenPdf, onOpenPanel }: {
  onOpenPdf: (src: string) => void;
  onOpenPanel: () => void;
}) {
  const [library, setLibrary] = useState<StoredPdfMeta[]>([]);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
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
    window.document.title = 'Noetix PDF Reader';
    void refreshLibrary();
  }, [refreshLibrary]);

  async function handleFiles(fileList: FileList | File[]) {
    const files = Array.from(fileList);
    if (!files.length || busy) return;
    setError('');
    setBusy(true);
    // Open the side panel synchronously inside the user gesture so it greets the PDF right away.
    onOpenPanel();

    const saved: StoredPdfMeta[] = [];
    const failures: string[] = [];
    for (const file of files) {
      try {
        saved.push(await saveLocalPdf(file));
      } catch (failure) {
        const reason = failure instanceof Error ? failure.message : 'Could not read this file.';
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
      setError(failures[0]!);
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

  const totalBytes = library.reduce((sum, item) => sum + item.sizeBytes, 0);

  return (
    <div className="upload-shell">
      <header className="upload-topbar">
        <div className="upload-brand">
          <img src={brandWordmark} alt="Noetix" />
          <span>PDF Reader</span>
        </div>
        <button type="button" className="reader-text-button primary" onClick={onOpenPanel}>
          <PanelRight size={13} />
          Noetix panel
        </button>
      </header>

      <main className="upload-main">
        <section className="upload-hero">
          <span className="upload-kicker">DIRECT PDF WORKSPACE</span>
          <h1>Read, highlight, and study any <mark>PDF</mark> directly.</h1>
          <p>
            Drop PDFs from your computer right here—no Chrome file-access settings needed.
            Select passages to highlight on the page, summarize chapters, attach notes, and ask AI with clickable page citations.
          </p>
        </section>

        <div
          className={`upload-dropzone${dragging ? ' is-dragging' : ''}${busy ? ' is-busy' : ''}`}
          role="button"
          tabIndex={0}
          aria-label="Upload PDF files"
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
          <input
            ref={inputRef}
            type="file"
            accept="application/pdf,.pdf"
            multiple
            hidden
            onChange={onFileInputChange}
          />
          <span className="upload-drop-icon" aria-hidden="true">
            <FileUp size={24} />
          </span>
          <h2>{dragging ? 'Drop your PDFs to open' : busy ? 'Saving PDF…' : 'Drag & drop PDFs here'}</h2>
          <p>Supports single or multiple PDF files up to 150 MB each</p>
          <button
            type="button"
            className="reader-text-button primary upload-choose-btn"
            disabled={busy}
            onClick={(event) => {
              event.stopPropagation();
              inputRef.current?.click();
            }}
          >
            <BookOpen size={14} />
            {busy ? 'Opening…' : 'Choose PDF files'}
          </button>
          <ul className="upload-feature-pills" aria-label="Included reader features">
            <li><Highlighter size={12} />On-page highlights</li>
            <li><Sparkles size={12} />AI summary &amp; chat</li>
            <li><StickyNote size={12} />Linked notes</li>
          </ul>
        </div>

        {error && (
          <div className="upload-error" role="alert">
            <span>{error}</span>
            <button type="button" onClick={() => setError('')} aria-label="Dismiss error">×</button>
          </div>
        )}

        {library.length > 0 && (
          <section className="upload-library" aria-label="Uploaded PDFs on this device">
            <div className="upload-library-head">
              <h2>Recent PDFs</h2>
              <span>{library.length} {library.length === 1 ? 'file' : 'files'} · {formatBytes(totalBytes)}</span>
            </div>
            <div className="upload-library-grid">
              {library.map((item) => (
                <article
                  key={item.id}
                  className="upload-card"
                  role="button"
                  tabIndex={0}
                  onClick={() => {
                    onOpenPanel();
                    onOpenPdf(uploadedPdfUrl(item.id, item.fileName));
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      onOpenPanel();
                      onOpenPdf(uploadedPdfUrl(item.id, item.fileName));
                    }
                  }}
                >
                  <div className="upload-card-icon" aria-hidden="true">
                    <FileText size={16} />
                  </div>
                  <div className="upload-card-body">
                    <strong title={item.fileName}>{item.fileName}</strong>
                    <small>
                      {item.pageCount ? `${item.pageCount.toLocaleString()} ${item.pageCount === 1 ? 'page' : 'pages'} · ` : ''}
                      {formatBytes(item.sizeBytes)} · {formatOpenedTime(item.lastOpenedAt)}
                    </small>
                  </div>
                  <span className="upload-card-open" aria-hidden="true">
                    <ArrowUpRight size={14} />
                  </span>
                  <button
                    type="button"
                    className="upload-card-delete"
                    title="Remove local copy"
                    aria-label={`Remove ${item.fileName}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      void removePdf(item.id);
                    }}
                  >
                    <Trash2 size={13} />
                  </button>
                </article>
              ))}
            </div>
            <p className="upload-foot">
              PDF files stay private in your browser on this device. When signed in, your summaries, highlights, notes, and chats stay backed up in your Noetix account.
            </p>
          </section>
        )}
      </main>
    </div>
  );
}
