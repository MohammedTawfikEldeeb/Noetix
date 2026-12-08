import { useRef, type ReactNode } from 'react';
import { ArrowRight, ChevronDown, Download, FileText, Globe } from 'lucide-react';
import { trackEvent } from '../analytics';
import { ChromeIcon, YouTubeIcon, storeUrl } from '../shared';
import { localePath, t } from '../i18n';
import { SectionHead, Tile } from './HomePage';
import { ExportDemo, WebDemo, YouTubeDemo } from './mockups';
import { PdfDemo } from './PdfDemo';
import { FEATURES, type FeatureContent, type FeatureId } from './features';
import { useReveal, useSpotlight } from './motion';

const DEMOS: Record<FeatureId, () => ReactNode> = { youtube: YouTubeDemo, pdf: PdfDemo, web: WebDemo, export: ExportDemo };
const ICONS: Record<FeatureId, ReactNode> = {
  youtube: <YouTubeIcon size={15}/>, pdf: <FileText size={20}/>, web: <Globe size={20}/>, export: <Download size={20}/>,
};

/** One page per thing people search for. The words come from features.ts; the demo is the home page's own. */
export function FeaturePage({ feature }: { feature: FeatureContent }) {
  const root = useRef<HTMLElement | null>(null);
  useReveal(root);
  useSpotlight(root);
  const Demo = DEMOS[feature.id];
  const install = (place: string) => <a className="button button-primary hero-btn-primary" href={storeUrl || '/login'} {...(storeUrl ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
    onClick={() => trackEvent('cta_install_clicked', { location: `feature_${feature.id}_${place}` })}><ChromeIcon size={19}/><span>{t('Add to Chrome')}</span></a>;

  return <main className="lp lp-feature" ref={root}>
    <section className="lp-hero">
      <div className="lp-blobs" aria-hidden="true"><i/><i/><i/></div>
      <div className="lp-grid-bg" aria-hidden="true"/>
      <div className="wrap lp-hero-inner">
        <div className="section-kicker">{t(feature.kicker)}</div>
        <h1>{t(feature.heading)}</h1>
        <p>{t(feature.lead)}</p>
        <div className="hero-actions">{install('hero')}<a className="button button-light hero-btn-secondary" href={localePath('/pricing')}><span>{t('See pricing')}</span><ArrowRight size={16}/></a></div>
        <div className="lp-stage lp-stage-hero"><div className="lp-stage-label">{t(feature.demoLabel)}</div><Demo/></div>
      </div>
    </section>

    <section className="lp-section wrap">
      <SectionHead kicker={t('HOW IT WORKS')} title={t('Three steps')} lead={t('Add Noetix to Chrome, sign in with Google, and start on what you have open.')}/>
      <div className="lp-bento">{feature.steps.map((step, n) => <Tile key={step.title} i={n} icon={<b>{n + 1}</b>} title={t(step.title)}>{t(step.text)}</Tile>)}</div>
    </section>

    <section className="lp-section lp-alt"><div className="wrap">
      <header className="lp-head" data-reveal><h2>{t(feature.detailsTitle)}</h2></header>
      <div className={`lp-bento${feature.details.length === 4 ? ' lp-bento-4' : ''}`}>{feature.details.map((detail, n) => <Tile key={detail.title} i={n} icon={ICONS[feature.id]} title={t(detail.title)}>{t(detail.text)}</Tile>)}</div>
    </div></section>

    <section className="lp-section wrap"><div className="lp-faq">
      <SectionHead kicker={t('FAQ')} title={t('Questions, answered.')} lead={t('AI answers can be wrong, so check anything important against the source.')}/>
      <div className="faq-list" data-reveal>{feature.faq.map(([question, answer]) => <details key={question}><summary>{t(question)}<ChevronDown/></summary><p>{t(answer)}</p></details>)}</div>
    </div></section>

    <section className="lp-section lp-alt"><div className="wrap">
      <header className="lp-head" data-reveal><h2>{t('Also in Noetix')}</h2></header>
      <div className="lp-bento">{FEATURES.filter((other) => other.id !== feature.id).map((other, n) =>
        <Tile key={other.id} i={n} icon={ICONS[other.id]} title={<a href={localePath(other.path)}>{t(other.name)}</a>}>{t(other.heading)}.</Tile>)}</div>
    </div></section>

    <section className="wrap"><div className="lp-cta" data-reveal>
      <div className="lp-blobs" aria-hidden="true"><i/><i/></div>
      <span className="section-kicker">{t('START FREE')}</span>
      <h2>{t('Try it on what you have open.')}</h2>
      <p>{t('Every new account gets a 7-day Pro trial with limited usage. No card needed.')}</p>
      <div className="hero-actions">{install('cta')}</div>
    </div></section>
  </main>;
}
