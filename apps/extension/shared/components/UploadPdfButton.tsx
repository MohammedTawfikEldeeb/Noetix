import { FileUp } from 'lucide-react';

type UploadPdfButtonProps = {
  onClick: () => void;
};

export function UploadPdfButton({ onClick }: UploadPdfButtonProps) {
  return (
    <button
      type="button"
      className="upload-pdf-trigger"
      title="Upload PDF"
      aria-label="Upload PDF"
      onClick={onClick}
    >
      <span className="upload-pdf-sign" aria-hidden="true">Upload PDF</span>
      <span className="upload-pdf-icon" aria-hidden="true">
        <FileUp size={17} />
      </span>
    </button>
  );
}
