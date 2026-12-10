type UploadPdfButtonProps = {
  onClick: () => void;
};

export function UploadPdfButton({ onClick }: UploadPdfButtonProps) {
  return (
    <button type="button" className="topbar-pill topbar-pill-pdf" title="Upload a PDF" aria-label="Upload a PDF" onClick={onClick}>
      <svg className="topbar-pill-glyph" width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true"><path d="M4 2h6.5L14 5.5V16H4z"/><path d="M10.5 2v3.5H14"/><path d="M9 13V8.5M7 10.5l2-2 2 2"/></svg>
      <span className="topbar-pill-pdf-label">Upload PDF</span>
    </button>
  );
}
