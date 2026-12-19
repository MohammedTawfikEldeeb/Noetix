import type { SVGProps } from 'react';

type P = SVGProps<SVGSVGElement> & { size?: number };
const base = (size = 18, rest: SVGProps<SVGSVGElement>) => ({
  width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true, ...rest,
});
const make = (d: string) => ({ size, ...rest }: P) => <svg {...base(size, rest)}><path d={d} /></svg>;
// Arrows that point along the reading direction turn around in right-to-left languages.
const makeDirectional = (d: string) => ({ size, className, ...rest }: P) => <svg {...base(size, rest)} className={`flip-rtl${className ? ` ${className}` : ''}`}><path d={d} /></svg>;

export const IconLibrary = make('M4 4h4v16H4zM10 4h4v16h-4zM16 5.5l3.8-1 3 14.5-3.8 1z');
export const IconYouTube = make('M3 8a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3zM10 9.5l4.5 2.5-4.5 2.5z');
export const IconPdf = make('M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M9 13h6M9 17h4');
export const IconGlobe = make('M12 3a9 9 0 1 0 0 18 9 9 0 1 0 0-18M3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18');
export const IconSlides = make('M3 4h18v12H3zM12 16v4M8 20h8');
export const IconSettings = make('M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z');
export const IconStar = make('M12 3l2.6 5.6L20 9.5l-4 4 1 6-5-3-5 3 1-6-4-4 5.4-.9z');
export const IconPanel = make('M3 7a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3zM9 4v16');
export const IconMoon = make('M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z');
export const IconSun = make('M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4');
export const IconArrowRight = makeDirectional('M5 12h14M13 6l6 6-6 6');
export const IconArrowUp = make('M12 19V5M5 12l7-7 7 7');
export const IconChevronDown = make('m6 9 6 6 6-6');
export const IconChevronRight = makeDirectional('m9 6 6 6-6 6');
export const IconChevronLeft = makeDirectional('m15 6-6 6 6 6');
export const IconCheck = make('m5 12 5 5 9-10');
export const IconInfo = make('M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M12 11v5M12 7.8v.2');
export const IconPlus = make('M12 5v14M5 12h14');
export const IconSearch = make('M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14M20 20l-3.5-3.5');
export const IconDownload = make('M12 4v12M6 11l6 6 6-6M5 20h14');
export const IconUpload = make('M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12');
export const IconSummary = make('M4 6h16M4 12h10M4 18h7');
export const IconPen = make('M12 20h9M16.5 3.5a2.1 2.1 0 1 1 3 3L7 19l-4 1 1-4z');
export const IconQuiz = make('M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14M12 17.5v.01');
export const IconCards = make('M5 7h12a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2zM7 3h12a2 2 0 0 1 2 2v10');
export const IconChat = make('M21 12a8 8 0 0 1-11.8 7L4 20l1-5A8 8 0 1 1 21 12z');
export const IconTrash = make('M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3');
export const IconPuzzle = make('M20 7h-3a2 2 0 0 1-2-2V2M9 18a2 2 0 1 1 4 0v3h3a2 2 0 0 0 2-2v-3a2 2 0 1 1 0-4V9a2 2 0 0 0-2-2h-3V5a2 2 0 1 0-4 0v2H6a2 2 0 0 0-2 2v3a2 2 0 1 1 0 4v3a2 2 0 0 0 2 2h3z');
export const IconPlay = ({ size = 16, ...rest }: P) => <svg {...base(size, rest)} fill="currentColor" stroke="none"><path d="M7 4v16l13-8z" /></svg>;
export const IconMenu = make('M4 7h16M4 12h16M4 17h16');
export const IconLogin = make('M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4M10 16l4-4-4-4M14 12H4');
export const IconX = make('M6 6l12 12M18 6 6 18');
export const IconSave = make('M5 4h14v17l-7-4-7 4z');
export const IconHighlight = make('m9 11-6 6v3h3l6-6M14 4l6 6-8 8-6-6z');
export const IconExternal = make('M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5');
export const IconRefresh = make('M3 12a9 9 0 0 1 15-6.7L21 8M21 3v5h-5M21 12a9 9 0 0 1-15 6.7L3 16M3 21v-5h5');

/** The YouTube mark, in its own red (brand colors stay fixed in dark mode). */
export function YtMark({ size = 22 }: { size?: number }) {
  return <svg width={size} height={(size * 24) / 34} viewBox="0 0 34 24" aria-hidden="true"><rect width="34" height="24" rx="7" fill="#E5352B" /><path d="M14 7l8 5-8 5z" fill="#fff" /></svg>;
}
export function PdfMark({ size = 22 }: { size?: number }) {
  return <span aria-hidden="true" style={{ width: size, height: (size * 16) / 22, borderRadius: 4, background: 'var(--pdf)', color: '#fff', font: `800 ${Math.round(size * 0.36)}px var(--font)`, display: 'inline-grid', placeItems: 'center' }}>PDF</span>;
}
export function WebMark({ size = 20 }: { size?: number }) {
  return <IconGlobe size={size} style={{ color: 'var(--web)' }} />;
}
export const IconCopy = make('M9 9h11v11H9zM5 15H4V4h11v1');
export const IconText = make('M4 6h16M4 10h16M4 14h10M4 18h7');
export const IconExpand = make('M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7');
export const IconCloud = make('M7 18a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 18 8.5a4 4 0 0 1-.5 9.5H7z');
export const IconUndo = make('M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11');
export const IconRedo = make('m15 14 5-5-5-5M20 9H9.5a5.5 5.5 0 0 0 0 11H13');
export const IconLogout = makeDirectional('M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l-5-5 5-5M5 12h11');
export const IconSelector = make('m8 9 4-4 4 4M16 15l-4 4-4-4');
export const IconApps = make('M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 17h6M17 14v6');
export const IconBolt = make('M13 2L4 14h7l-1 8 9-12h-7z');
export const IconGift = make('M4 11h16v10H4zM3 7h18v4H3zM12 7v14M12 7c-1.5-3-5.5-3.5-5.5-1S9.5 7 12 7zM12 7c1.5-3 5.5-3.5 5.5-1S14.5 7 12 7z');
export const IconBoard = make('M3 5h18v11H3zM12 3v2M12 16l-3 5M12 16l3 5M7 9.5h6M7 12.5h4');
export const IconPause = make('M8 5v14M16 5v14');
export const IconSkipBack = make('M19 20L9 12l10-8v16zM5 19V5');
export const IconSkipForward = make('M5 4l10 8-10 8V4zM19 5v14');
export const IconVolume = make('M11 5L6 9H2v6h4l5 4V5zM15.5 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12');
export const IconVolumeOff = make('M11 5L6 9H2v6h4l5 4V5zM22 9l-6 6M16 9l6 6');
