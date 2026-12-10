import { EXTENSION_LIVE } from '../lib/supabase';
import { t } from '../i18n';
import { useEffect, useState, type ComponentType } from 'react';
import { avatarUrl, displayName, useAuth } from '../lib/auth';
import { getBillingMe, type BillingMe } from '../lib/api';
import { Link, useRouter } from '../lib/router';
import { CreditMeter, WelcomeGift } from './Credits';
import { LanguagePicker } from './LanguagePicker';
import { LogoMark, Wordmark } from './Logo';
import { IconGlobe, IconLibrary, IconPanel, IconPdf, IconSettings, IconSlides, IconYouTube } from './icons';

const NAV: { to: string; label: string; icon: ComponentType<{ size?: number }>; match: (p: string) => boolean }[] = [
  { to: '/library', label: t('Library'), icon: IconLibrary, match: (p) => p.startsWith('/library') },
  { to: '/youtube', label: 'YouTube', icon: IconYouTube, match: (p) => p.startsWith('/youtube') },
  { to: '/pdf', label: 'PDF', icon: IconPdf, match: (p) => p.startsWith('/pdf') },
  ...(EXTENSION_LIVE ? [{ to: '/web', label: t('Web page'), icon: IconGlobe, match: (p: string) => p.startsWith('/web') }] : []),
  { to: '/slides', label: t('Slides'), icon: IconSlides, match: (p) => p.startsWith('/slides') },
];

let cachedPlan: BillingMe | null = null;

export function Sidebar() {
  const { path } = useRouter();
  const { session } = useAuth();
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('noetix.v2.sidebar') !== 'open'); // collapsed unless the user opened it
  const [plan, setPlan] = useState<BillingMe | null>(cachedPlan);

  useEffect(() => {
    if (!session || cachedPlan) return;
    getBillingMe().then((p) => { cachedPlan = p; setPlan(p); }).catch(() => undefined);
  }, [session]);

  const toggle = () => {
    const next = !collapsed;
    setCollapsed(next);
    localStorage.setItem('noetix.v2.sidebar', next ? 'collapsed' : 'open');
  };
  const planName = plan ? t('{plan} plan', { plan: plan.plan.name }) : '';
  const name = displayName(session);
  const avatar = avatarUrl(session);

  return (
    <nav aria-label={t("Main")} className={`sidebar${collapsed ? ' collapsed' : ''}`}>
      <div className="sidebar-top">
        <Link to="/" className="brand" aria-label={t("Noetix home")}><LogoMark /><span className="label"><Wordmark /></span></Link>
        <button className="icon-btn sm collapse" onClick={toggle} aria-label={collapsed ? t('Expand the sidebar') : t('Collapse the sidebar')} aria-expanded={!collapsed}><IconPanel size={15} /></button>
      </div>
      <div className="nav">
        {NAV.map(({ to, label, icon: Icon, match }) => (
          <Link key={to} to={to} className={`nav-item${match(path) ? ' active' : ''}`} aria-current={match(path) ? 'page' : undefined} title={collapsed ? label : undefined}>
            <Icon size={19} /><span className="label">{label}</span>
          </Link>
        ))}
      </div>
      <div className="sidebar-bottom">
        {session && <CreditMeter collapsed={collapsed} planId={plan?.plan.id} />}
        {session && <WelcomeGift />}
        <LanguagePicker compact={collapsed} />
        <Link to="/preferences" className={`nav-item${path === '/preferences' ? ' active' : ''}`} title={collapsed ? t('Preferences') : undefined}><IconSettings size={18} /><span className="label">{t("Preferences")}</span></Link>
        {session ? (
          <Link to="/preferences#plan" className="user-row">
            <span className="avatar">{avatar ? <img src={avatar} alt="" referrerPolicy="no-referrer" /> : name.slice(0, 1).toUpperCase()}</span>
            <span className="who label"><span>{name}</span><span>{planName || ' '}</span></span>
          </Link>
        ) : (
          <Link to={`/login?next=${encodeURIComponent(path)}`} className="btn dark block"><span className="label">{t("Sign in")}</span></Link>
        )}
        {!collapsed && (
          <div className="side-links">
            <Link to="/privacy">{t('Privacy')}</Link><Link to="/terms">{t('Terms')}</Link><Link to="/contact">{t('Contact')}</Link>
          </div>
        )}
      </div>
    </nav>
  );
}

/** A plan change elsewhere (checkout, cancel) should show in the sidebar. */
export function forgetPlan() {
  cachedPlan = null;
}
