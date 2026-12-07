import wordmark from '../../../assets/fullword_notix_withoutbackground.png';
import appIcon from '../../../assets/n_icon_withoutbackground.png';
import { FEATURES } from './landing/features';
import { localePath, t } from './i18n';

export const storeUrl = import.meta.env.VITE_CHROME_WEB_STORE_URL as string | undefined;

/** Public support phone. The Central Bank of Egypt requires it on the site for payment activation. */
export const SUPPORT_PHONE = (import.meta.env.VITE_SUPPORT_PHONE as string | undefined) || '+20 109 406 4673';
export const SUPPORT_PHONE_HREF = `tel:${SUPPORT_PHONE.replace(/[^\d+]/g, '')}`;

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
      <a href={localePath('/#how-it-works')}>{t('How it works')}</a>{FEATURES.map((feature) => <a key={feature.id} href={localePath(feature.path)}>{t(feature.name)}</a>)}<a href={localePath('/pricing')}>{t('Pricing')}</a><a href="/terms">{t('Terms')}</a><a href="/privacy">{t('Privacy')}</a><a href="/refund">{t('Refund policy')}</a><a href="/contact">{t('Contact')}</a><a href={SUPPORT_PHONE_HREF} dir="ltr">{SUPPORT_PHONE}</a>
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
