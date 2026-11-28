import { isUploadedPdfUrl } from '../../../shared/utils/url';

/**
 * Access to a PDF's bytes, kept apart from pdf.js so the side panel loads that library only
 * when a PDF is actually opened.
 */

export const MAX_PDF_BYTES = 150 * 1024 * 1024;

export class PdfAccessError extends Error {
  constructor(message: string, readonly kind: 'site' | 'file') {
    super(message);
    this.name = 'PdfAccessError';
  }
}

export class PdfReadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PdfReadError';
  }
}

const originPattern = (url: URL) => (url.protocol === 'file:' ? 'file:///*' : `${url.origin}/*`);

/** Whether Noetix may read this PDF now (uploaded local PDF, site access, or file access). */
export async function hasPdfAccess(rawUrl: string): Promise<boolean> {
  if (isUploadedPdfUrl(rawUrl)) return true;
  const url = new URL(rawUrl);
  if (url.protocol === 'file:' && !(await chrome.extension.isAllowedFileSchemeAccess())) return false;
  return chrome.permissions.contains({ origins: [originPattern(url)] });
}

/** Asks for access from a click in the panel (a user gesture). False when refused. */
export async function requestPdfAccess(rawUrl: string): Promise<boolean> {
  if (isUploadedPdfUrl(rawUrl)) return true;
  return chrome.permissions.request({ origins: [originPattern(new URL(rawUrl))] });
}

/** For a page that would not give up its text: is it actually a PDF served without a .pdf URL? */
export async function isPdfResponse(rawUrl: string): Promise<boolean> {
  try {
    const response = await fetch(rawUrl, { method: 'HEAD', credentials: 'include' });
    return (response.headers.get('content-type') || '').toLowerCase().includes('application/pdf');
  } catch {
    return false;
  }
}
