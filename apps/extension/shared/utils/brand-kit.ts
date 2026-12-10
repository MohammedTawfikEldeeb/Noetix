import { BRAND_MAX, isAccent, isLogoData, LOGO_MAX, type Deck } from '@noetix/slides';
import { getKv, setKv } from '../storage/sync-kv';

/** The person's own identity for slides: kept on this device so every new deck starts with it. */
export interface BrandKit { name: string; org: string; logo: string; accent: string }

const KEY = 'noetix.v2.brandKit';
export const EMPTY_KIT: BrandKit = { name: '', org: '', logo: '', accent: '' };

export function loadBrandKit(): BrandKit {
  try {
    const raw = JSON.parse(getKv(KEY) ?? 'null') as Partial<BrandKit> | null;
    if (!raw) return EMPTY_KIT;
    return {
      name: String(raw.name ?? '').slice(0, 80),
      org: String(raw.org ?? '').slice(0, BRAND_MAX),
      logo: isLogoData(raw.logo) ? raw.logo : '',
      accent: isAccent(raw.accent) ? raw.accent : '',
    };
  } catch {
    return EMPTY_KIT;
  }
}

export function saveBrandKit(kit: BrandKit): void {
  try {
    setKv(KEY, JSON.stringify(kit));
  } catch {
    /* full storage just means it isn't remembered */
  }
}

const readAsDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Could not read that image.'));
    reader.readAsDataURL(blob);
  });

/**
 * A logo file as a small data URL a deck can carry: PNG, JPEG and WebP are scaled to at most
 * 600×300 (enough for a sharp cover at full screen) and kept transparent; a small SVG is kept as it is.
 */
export async function logoFromFile(file: File): Promise<string> {
  if (file.size > 8 * 1024 * 1024) throw new Error('That image is over 8 MB. Pick a smaller logo.');
  if (file.type === 'image/svg+xml') {
    const url = await readAsDataUrl(file);
    if (isLogoData(url)) return url;
  }
  if (!/^image\/(png|jpeg|webp|svg\+xml|gif)$/.test(file.type)) throw new Error('Use a PNG, JPG, WebP or SVG image.');
  const source = await readAsDataUrl(file);
  const img = new Image();
  img.src = source;
  await img.decode().catch(() => {
    throw new Error('Could not read that image.');
  });
  for (const [maxW, maxH] of [[600, 300], [420, 210], [300, 150]] as const) {
    const scale = Math.min(1, maxW / img.naturalWidth, maxH / img.naturalHeight);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    canvas.getContext('2d')?.drawImage(img, 0, 0, canvas.width, canvas.height);
    const png = canvas.toDataURL('image/png');
    if (png.length <= LOGO_MAX) return png;
    const webp = canvas.toDataURL('image/webp', 0.9);
    if (webp.startsWith('data:image/webp') && webp.length <= LOGO_MAX) return webp;
  }
  throw new Error('That logo is too detailed to fit. Try a simpler or smaller image.');
}

/**
 * The deck carrying the kit: the organization and logo in the footer, the brand color as the
 * accent, and the cover introducing the presenter and organization.
 */
export function applyBrandKit(deck: Deck, kit: BrandKit): Deck {
  const name = kit.name.trim();
  const org = kit.org.trim().slice(0, BRAND_MAX);
  const labels = { ...deck.labels };
  if (org) labels.brand = org;
  else if (kit.logo) labels.brand = '';
  else delete labels.brand;
  if (kit.logo) labels.logo = kit.logo;
  else delete labels.logo;
  if (kit.accent) labels.accent = kit.accent;
  else delete labels.accent;
  const slides = deck.slides.map((s, i) =>
    i === 0 && s.layout === 'cover' ? { ...s, kicker: org || s.kicker, subtitle: name || s.subtitle } : s,
  );
  return { ...deck, labels, slides };
}
