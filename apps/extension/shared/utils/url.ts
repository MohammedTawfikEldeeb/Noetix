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

/** Classifies a tab URL for the side panel: YouTube, PDF, readable webpage, or unsupported (browser pages). */
export function classifyPage(url: string, title: string): { url: string; title: string; type: 'youtube' | 'webpage' | 'pdf' | 'unsupported' } {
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
