export function canonicalUrl(raw: string): string {
  try {
    const url = new URL(raw);
    url.hash = '';
    for (const key of [...url.searchParams.keys()]) {
      if (
        key.toLowerCase().startsWith('utm_') ||
        ['fbclid', 'gclid', 'dclid', 'mc_cid', 'mc_eid', 'ref', 'source'].includes(key.toLowerCase())
      ) {
        url.searchParams.delete(key);
      }
    }
    url.hostname = url.hostname.toLowerCase().replace(/\.$/, '');
    url.pathname = url.pathname.replace(/\/{2,}/g, '/') || '/';
    return url.toString();
  } catch {
    return raw;
  }
}

export function isWebPage(rawUrl?: string): boolean {
  try {
    const url = new URL(rawUrl || '');
    return (
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      url.hostname !== 'youtube.com' &&
      !url.hostname.endsWith('.youtube.com') &&
      url.hostname !== 'youtu.be'
    );
  } catch {
    return false;
  }
}

export function youtubeVideoId(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    const parsed = new URL(url);
    if (parsed.hostname !== 'youtu.be' && parsed.hostname !== 'youtube.com' && !parsed.hostname.endsWith('.youtube.com')) {
      return undefined;
    }
    const pathId = parsed.pathname.match(/^\/(?:shorts|embed|live)\/([\w-]{11})/i)?.[1];
    const id = parsed.hostname === 'youtu.be'
      ? parsed.pathname.split('/').filter(Boolean)[0]
      : parsed.searchParams.get('v') ?? pathId;
    return id && /^[\w-]{11}$/.test(id) ? id : undefined;
  } catch {
    return undefined;
  }
}

export function displayVideoTitle(title: string): string {
  return title.replace(/\s*-\s*YouTube\s*$/i, '').trim() || 'YouTube video';
}

/** Whether a URL points at a PDF by its path (`.pdf`), on the web or on this computer. */
export function isPdfUrl(rawUrl?: string): boolean {
  try {
    const url = new URL(rawUrl || '');
    return ['http:', 'https:', 'file:'].includes(url.protocol) && /\.pdf$/i.test(decodeURIComponent(url.pathname));
  } catch {
    return false;
  }
}

/** A readable name for a PDF tab: its title when Chrome has one, else the file name. */
export function pdfFileName(rawUrl: string): string {
  try {
    const name = decodeURIComponent(new URL(rawUrl).pathname.split('/').filter(Boolean).pop() || '');
    return name || 'document.pdf';
  } catch {
    return 'document.pdf';
  }
}

/** Synthetic protocol for PDFs uploaded directly into Noetix Reader (stored in IndexedDB). */
export const UPLOADED_PDF_PROTOCOL = 'noetix-pdf:';

const UPLOADED_PDF_HASH = /^[0-9a-f]{64}$/i;

/** Synthetic URL identifying an uploaded local PDF by its SHA-256 content hash. */
export function uploadedPdfUrl(sha256: string, fileName: string): string {
  const cleanName = fileName.trim() || 'document.pdf';
  return `${UPLOADED_PDF_PROTOCOL}//local/${sha256.toLowerCase()}/${encodeURIComponent(cleanName)}`;
}

/** The 64-char SHA-256 hash for an uploaded local PDF URL, or null. */
export function uploadedPdfId(rawUrl?: string): string | null {
  try {
    const url = new URL(rawUrl || '');
    if (url.protocol !== UPLOADED_PDF_PROTOCOL || url.hostname !== 'local') return null;
    const [hash] = url.pathname.split('/').filter(Boolean);
    return hash && UPLOADED_PDF_HASH.test(hash) ? hash.toLowerCase() : null;
  } catch {
    return null;
  }
}

/** Whether a URL refers to a locally uploaded PDF stored in Noetix Reader. */
export function isUploadedPdfUrl(rawUrl?: string): boolean {
  return Boolean(uploadedPdfId(rawUrl));
}

/** A PDF address the Noetix reader is willing to open, or null. */
export function readerSourceParam(value: string | null | undefined): string | null {
  try {
    const url = new URL(value || '');
    if (['http:', 'https:', 'file:'].includes(url.protocol)) return url.toString();
    return uploadedPdfId(url.toString()) ? url.toString() : null;
  } catch {
    return null;
  }
}

/** Whether a URL is Noetix's own `reader.html` extension page (with or without `?src=`). */
export function isReaderTab(rawUrl?: string): boolean {
  try {
    const url = new URL(rawUrl || '');
    const ownId = (globalThis as { chrome?: { runtime?: { id?: string } } }).chrome?.runtime?.id;
    return url.protocol === 'chrome-extension:' && url.pathname === '/reader.html' && (!ownId || url.hostname === ownId);
  } catch {
    return false;
  }
}

/** The PDF shown by this tab when it is the Noetix reader, else null. */
export function readerSource(rawUrl: string | undefined): string | null {
  if (!isReaderTab(rawUrl)) return null;
  try {
    return readerSourceParam(new URL(rawUrl!).searchParams.get('src'));
  } catch {
    return null;
  }
}

/** Whether a URL is the Noetix Reader Upload Hub (reader.html with no PDF open). */
export function isReaderHome(rawUrl?: string): boolean {
  return isReaderTab(rawUrl) && !readerSource(rawUrl);
}

/** Classifies a tab URL for the side panel: YouTube, PDF, PDF Upload Hub, readable webpage, or unsupported (browser pages). */
export function classifyPage(url: string, title: string): { url: string; title: string; type: 'youtube' | 'webpage' | 'pdf' | 'pdf-upload' | 'unsupported' } {
  // The Noetix reader stands for the PDF it shows.
  const source = readerSource(url);
  if (source) return { url: source, title: title || pdfFileName(source), type: 'pdf' };
  if (isReaderHome(url)) return { url, title: 'Noetix PDF Reader', type: 'pdf-upload' };
  try {
    const parsed = new URL(url);
    const youtube = parsed.hostname === 'youtube.com' || parsed.hostname.endsWith('.youtube.com') || parsed.hostname === 'youtu.be';
    if (!youtube && isPdfUrl(url)) return { url, title: title || pdfFileName(url), type: 'pdf' };
    const type = youtube ? 'youtube' : parsed.protocol === 'http:' || parsed.protocol === 'https:' ? 'webpage' : 'unsupported';
    return { url, title: title || parsed.hostname, type };
  } catch {
    return { url, title, type: 'unsupported' };
  }
}
