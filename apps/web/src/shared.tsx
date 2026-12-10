import wordmark from '../../../assets/fullword_notix_withoutbackground.png';
import appIcon from '../../../assets/n_icon_withoutbackground.png';
import { FEATURES } from './landing/features';
import { localePath, t } from './i18n';

// The Chrome listing is public, so the install buttons always go straight to the store, never to a sign-in.
// The store accepts the bare extension ID in its URL; the env var can still override it.
export const storeUrl = (import.meta.env.VITE_CHROME_WEB_STORE_URL as string | undefined) || 'https://chromewebstore.google.com/detail/hckcigeceaokohhaefbecgfpmhbmjhdh';
export const edgeUrl = (import.meta.env.VITE_EDGE_ADDONS_URL as string | undefined) || undefined;
export const firefoxUrl = (import.meta.env.VITE_FIREFOX_ADDONS_URL as string | undefined) || undefined;

export function Brand({ compact = false }: { compact?: boolean }) {
  return <a className={`brand${compact ? ' brand-compact' : ''}`} href={localePath('/')} aria-label={t('Noetix home')}><img src={compact ? appIcon : wordmark} alt="Noetix"/></a>;
}

export function YouTubeIcon({ size = 18 }: { size?: number }) {
  return (
    <svg width={size * 1.42} height={size} viewBox="0 0 28 20" fill="none" xmlns="http://www.w3.org/2000/svg" className="youtube-icon" aria-hidden="true">
      <path d="M27.4 3.11A3.52 3.52 0 0 0 24.93.63C22.74 0 14 0 14 0S5.26 0 3.07.63A3.52 3.52 0 0 0 .6 3.11C0 5.32 0 10 0 10s0 4.68.6 6.89a3.52 3.52 0 0 0 2.47 2.48C5.26 20 14 20 14 20s8.74 0 10.93-.63a3.52 3.52 0 0 0 2.47-2.48C28 14.68 28 10 28 10s0-4.68-.6-6.89z" fill="#FF0033" />
      <path d="M11.2 14.29 18.46 10 11.2 5.71z" fill="#fff" />
    </svg>
  );
}

export function ChromeIcon({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" className="chrome-icon" aria-hidden="true">
      <path d="M12 0C8.21 0 4.831 1.757 2.632 4.501l3.953 6.848A5.454 5.454 0 0 1 12 6.545h10.691A12 12 0 0 0 12 0z" fill="#EA4335" />
      <path d="M1.931 5.47A11.943 11.943 0 0 0 0 12c0 6.012 4.42 10.991 10.189 11.864l3.953-6.847a5.45 5.45 0 0 1-6.865-2.29z" fill="#34A853" />
      <path d="M15.273 7.636a5.446 5.446 0 0 1 1.45 7.09l.002.001h-.002l-5.344 9.257c.206.01.413.016.621.016 6.627 0 12-5.373 12-12 0-1.54-.29-3.011-.818-4.364z" fill="#FBBC05" />
      <circle cx="12" cy="12" r="5.454" fill="#ffffff" />
      <circle cx="12" cy="12" r="4.364" fill="#4285F4" />
    </svg>
  );
}

export function SiteFooter() {
  return <footer className="site-footer"><div className="wrap footer-content">
    <div className="footer-brand"><Brand/><span>{t('Understand More. Remember Better.')}</span></div>
    <nav className="footer-links" aria-label={t('Footer')}>
      <a href={localePath('/#how-it-works')}>{t('How it works')}</a>{FEATURES.map((feature) => <a key={feature.id} href={localePath(feature.path)}>{t(feature.name)}</a>)}<a href={localePath('/pricing')}>{t('Pricing')}</a><a href="/terms">{t('Terms')}</a><a href="/privacy">{t('Privacy')}</a><a href="/refund">{t('Refund policy')}</a><a href="/contact">{t('Contact')}</a>
    </nav>
    <nav className="footer-social" aria-label={t('Social media')}>
      {SOCIAL_LINKS.map((s) => <a key={s.name} href={s.href} target="_blank" rel="noopener noreferrer" aria-label={t('Noetix on {name}', { name: s.name })} title={s.name}>
        <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><path d={s.path}/></svg>
      </a>)}
    </nav>
  </div></footer>;
}

export const SOCIAL_LINKS = [
  { name: 'TikTok', href: 'https://www.tiktok.com/@noetixlearning', path: 'M16.6 5.82A4.28 4.28 0 0 1 15.54 3h-3.09v12.4a2.59 2.59 0 0 1-2.59 2.5 2.59 2.59 0 0 1 0-5.18c.27 0 .53.04.77.12V9.68a5.7 5.7 0 0 0-.77-.05 5.69 5.69 0 1 0 5.69 5.69V9.01a7.35 7.35 0 0 0 4.3 1.38V7.3a4.3 4.3 0 0 1-3.25-1.48z' },
  { name: 'Instagram', href: 'https://www.instagram.com/noetixhub/', path: 'M12 2.16c3.2 0 3.58.01 4.85.07 3.25.15 4.77 1.69 4.92 4.92.06 1.27.07 1.65.07 4.85s-.01 3.58-.07 4.85c-.15 3.23-1.66 4.77-4.92 4.92-1.27.06-1.64.07-4.85.07s-3.58-.01-4.85-.07c-3.26-.15-4.77-1.7-4.92-4.92C2.17 15.58 2.16 15.2 2.16 12s.01-3.58.07-4.85C2.38 3.92 3.9 2.38 7.15 2.23 8.42 2.17 8.8 2.16 12 2.16zM12 0C8.74 0 8.33.01 7.05.07 2.7.27.27 2.69.07 7.05.01 8.33 0 8.74 0 12s.01 3.67.07 4.95c.2 4.36 2.62 6.78 6.98 6.98C8.33 23.99 8.74 24 12 24s3.67-.01 4.95-.07c4.35-.2 6.78-2.62 6.98-6.98.06-1.28.07-1.69.07-4.95s-.01-3.67-.07-4.95c-.2-4.35-2.62-6.78-6.98-6.98C15.67.01 15.26 0 12 0zm0 5.84a6.16 6.16 0 1 0 0 12.32 6.16 6.16 0 0 0 0-12.32zM12 16a4 4 0 1 1 0-8 4 4 0 0 1 0 8zm6.4-11.85a1.44 1.44 0 1 0 0 2.88 1.44 1.44 0 0 0 0-2.88z' },
  { name: 'YouTube', href: 'https://www.youtube.com/@Noetix-extension', path: 'M23.5 6.2a3 3 0 0 0-2.1-2.1C19.5 3.6 12 3.6 12 3.6s-7.5 0-9.4.5A3 3 0 0 0 .5 6.2C0 8.1 0 12 0 12s0 3.9.5 5.8a3 3 0 0 0 2.1 2.1c1.9.5 9.4.5 9.4.5s7.5 0 9.4-.5a3 3 0 0 0 2.1-2.1c.5-1.9.5-5.8.5-5.8s0-3.9-.5-5.8zM9.6 15.6V8.4l6.2 3.6-6.2 3.6z' },
];

/** Brave and Firefox: the brand glyphs in their brand color. Edge: a simplified wave mark. */
export function BraveIcon({ size = 18 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"><path fill="#FB542B" d="M15.68 0l2.096 2.38s1.84-.512 2.709.358c.868.87 1.584 1.638 1.584 1.638l-.562 1.381.715 2.047s-2.104 7.98-2.35 8.955c-.486 1.919-.818 2.66-2.198 3.633-1.38.972-3.884 2.66-4.293 2.916-.409.256-.92.692-1.38.692-.46 0-.97-.436-1.38-.692a185.796 185.796 0 01-4.293-2.916c-1.38-.973-1.712-1.714-2.197-3.633-.247-.975-2.351-8.955-2.351-8.955l.715-2.047-.562-1.381s.716-.768 1.585-1.638c.868-.87 2.708-.358 2.708-.358L8.321 0h7.36zm-3.679 14.936c-.14 0-1.038.317-1.758.69-.72.373-1.242.637-1.409.742-.167.104-.065.301.087.409.152.107 2.194 1.69 2.393 1.866.198.175.489.464.687.464.198 0 .49-.29.688-.464.198-.175 2.24-1.759 2.392-1.866.152-.108.254-.305.087-.41-.167-.104-.689-.368-1.41-.741-.72-.373-1.617-.69-1.757-.69zm0-11.278s-.409.001-1.022.206-1.278.46-1.584.46c-.307 0-2.581-.434-2.581-.434S4.119 7.152 4.119 7.849c0 .697.339.881.68 1.243l2.02 2.149c.192.203.59.511.356 1.066-.235.555-.58 1.26-.196 1.977.384.716 1.042 1.194 1.464 1.115.421-.08 1.412-.598 1.776-.834.364-.237 1.518-1.19 1.518-1.554 0-.365-1.193-1.02-1.413-1.168-.22-.15-1.226-.725-1.247-.95-.02-.227-.012-.293.284-.851.297-.559.831-1.304.742-1.8-.089-.495-.95-.753-1.565-.986-.615-.232-1.799-.671-1.947-.74-.148-.068-.11-.133.339-.175.448-.043 1.719-.212 2.292-.052.573.16 1.552.403 1.632.532.079.13.149.134.067.579-.081.445-.5 2.581-.541 2.96-.04.38-.12.63.288.724.409.094 1.097.256 1.333.256s.924-.162 1.333-.256c.408-.093.329-.344.288-.723-.04-.38-.46-2.516-.541-2.961-.082-.445-.012-.45.067-.579.08-.129 1.059-.372 1.632-.532.573-.16 1.845.009 2.292.052.449.042.487.107.339.175-.148.069-1.332.508-1.947.74-.615.233-1.476.49-1.565.986-.09.496.445 1.241.742 1.8.297.558.304.624.284.85-.02.226-1.026.802-1.247.95-.22.15-1.413.804-1.413 1.169 0 .364 1.154 1.317 1.518 1.554.364.236 1.355.755 1.776.834.422.079 1.08-.4 1.464-1.115.384-.716.039-1.422-.195-1.977-.235-.555.163-.863.355-1.066l2.02-2.149c.341-.362.68-.546.68-1.243 0-.697-2.695-3.96-2.695-3.96s-2.274.436-2.58.436c-.307 0-.972-.256-1.585-.461-.613-.205-1.022-.206-1.022-.206z"/></svg>;
}

export function EdgeIcon({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="edge-a" x1="2" y1="18" x2="22" y2="8" gradientUnits="userSpaceOnUse"><stop stopColor="#0C59A4"/><stop offset="1" stopColor="#1B9DE2"/></linearGradient>
        <linearGradient id="edge-b" x1="4" y1="22" x2="21" y2="14" gradientUnits="userSpaceOnUse"><stop stopColor="#35C1F1"/><stop offset="1" stopColor="#3DD28A"/></linearGradient>
      </defs>
      <path d="M12 1C5.9 1 1 5.9 1 12c0 3.2 1.4 6.1 3.6 8.1-.9-2-.9-4.3.3-6.2 1.3-2.2 3.9-3.4 6.5-3.1 2.3.3 3.6 1.5 4 3 .3 1.2-.2 2.300-1.200 3-.8.6-1.900.9-3.100.8 1.700 1.700 4.500 2 6.800.8-.6.4-1.300.700-2 .9 1.700 0 3.400-.6 4.700-1.600C22.200 17 23 14.600 23 12 23 5.900 18.100 1 12 1Z" fill="url(#edge-a)"/>
      <path d="M4.600 20.100c2.200 1.900 5.200 2.900 8.300 2.500 3.600-.5 6.500-2.600 8-5.600-1.700 1.700-4.200 2.400-6.600 1.900-2.700-.6-4.400-2.600-4.200-4.700-1.800.8-3 2.500-3.200 4.400-.1 1.100.1 2.100.5 3-1.100-.3-2.100-.9-2.800-1.500Z" fill="url(#edge-b)"/>
    </svg>
  );
}

export function FirefoxIcon({ size = 18 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"><path fill="#FF7139" d="M8.824 7.287c.008 0 .004 0 0 0zm-2.8-1.4c.006 0 .003 0 0 0zm16.754 2.161c-.505-1.215-1.53-2.528-2.333-2.943.654 1.283 1.033 2.57 1.177 3.53l.002.02c-1.314-3.278-3.544-4.6-5.366-7.477-.091-.147-.184-.292-.273-.446a3.545 3.545 0 01-.13-.24 2.118 2.118 0 01-.172-.46.03.03 0 00-.027-.03.038.038 0 00-.021 0l-.006.001a.037.037 0 00-.01.005L15.624 0c-2.585 1.515-3.657 4.168-3.932 5.856a6.197 6.197 0 00-2.305.587.297.297 0 00-.147.37c.057.162.24.24.396.17a5.622 5.622 0 012.008-.523l.067-.005a5.847 5.847 0 011.957.222l.095.03a5.816 5.816 0 01.616.228c.08.036.16.073.238.112l.107.055a5.835 5.835 0 01.368.211 5.953 5.953 0 012.034 2.104c-.62-.437-1.733-.868-2.803-.681 4.183 2.09 3.06 9.292-2.737 9.02a5.164 5.164 0 01-1.513-.292 4.42 4.42 0 01-.538-.232c-1.42-.735-2.593-2.121-2.74-3.806 0 0 .537-2 3.845-2 .357 0 1.38-.998 1.398-1.287-.005-.095-2.029-.9-2.817-1.677-.422-.416-.622-.616-.8-.767a3.47 3.47 0 00-.301-.227 5.388 5.388 0 01-.032-2.842c-1.195.544-2.124 1.403-2.8 2.163h-.006c-.46-.584-.428-2.51-.402-2.913-.006-.025-.343.176-.389.206-.406.29-.787.616-1.136.974-.397.403-.76.839-1.085 1.303a9.816 9.816 0 00-1.562 3.52c-.003.013-.11.487-.19 1.073-.013.09-.026.181-.037.272a7.8 7.8 0 00-.069.667l-.002.034-.023.387-.001.06C.386 18.795 5.593 24 12.016 24c5.752 0 10.527-4.176 11.463-9.661.02-.149.035-.298.052-.448.232-1.994-.025-4.09-.753-5.844z"/></svg>;
}
