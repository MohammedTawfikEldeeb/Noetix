import { useRef, type ReactNode } from 'react';
import { ArrowRight, ChevronDown, Download, FileText, Globe } from 'lucide-react';
import { trackEvent } from '../analytics';
import { ChromeIcon, YouTubeIcon, storeUrl } from '../shared';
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
    onClick={() => trackEvent('cta_install_clicked', { location: `feature_${feature.id}_${place}` })}><ChromeIcon size={19}/><span>Add to Chrome</span></a>;

  return <main className="lp lp-feature" ref={root}>
    <section className="lp-hero">
      <div className="lp-blobs" aria-hidden="true"><i/><i/><i/></div>
      <div className="lp-grid-bg" aria-hidden="true"/>
      <div className="wrap lp-hero-inner">
        <div className="section-kicker">{feature.kicker}</div>
        <h1>{feature.heading}</h1>
        <p>{feature.lead}</p>
        <div className="hero-actions">{install('hero')}<a className="button button-light hero-btn-secondary" href="/pricing"><span>See pricing</span><ArrowRight size={16}/></a></div>
        <div className="lp-stage lp-stage-hero"><div className="lp-stage-label">{feature.demoLabel}</div><Demo/></div>
      </div>
    </section>

    <section className="lp-section wrap">
      <SectionHead kicker="HOW IT WORKS" title="Three steps" lead="Add Noetix to Chrome, sign in with Google, and start on what you have open."/>
      <div className="lp-bento">{feature.steps.map((step, n) => <Tile key={step.title} i={n} icon={<b>{n + 1}</b>} title={step.title}>{step.text}</Tile>)}</div>
    </section>

    <section className="lp-section lp-alt"><div className="wrap">
      <header className="lp-head" data-reveal><h2>{feature.detailsTitle}</h2></header>
      <div className="lp-bento">{feature.details.map((detail, n) => <Tile key={detail.title} i={n} icon={ICONS[feature.id]} title={detail.title}>{detail.text}</Tile>)}</div>
    </div></section>

    <section className="lp-section wrap"><div className="lp-faq">
      <SectionHead kicker="FAQ" title="Questions, answered." lead="AI answers can be wrong, so check anything important against the source."/>
      <div className="faq-list" data-reveal>{feature.faq.map(([question, answer]) => <details key={question}><summary>{question}<ChevronDown/></summary><p>{answer}</p></details>)}</div>
    </div></section>

    <section className="lp-section lp-alt"><div className="wrap">
      <header className="lp-head" data-reveal><h2>Also in Noetix</h2></header>
      <div className="lp-bento">{FEATURES.filter((other) => other.id !== feature.id).map((other, n) =>
        <Tile key={other.id} i={n} icon={ICONS[other.id]} title={<a href={other.path}>{other.name}</a>}>{other.heading}.</Tile>)}</div>
    </div></section>

    <section className="wrap"><div className="lp-cta" data-reveal>
      <div className="lp-blobs" aria-hidden="true"><i/><i/></div>
      <span className="section-kicker">START FREE</span>
      <h2>Try it on what you have open.</h2>
      <p>Every new account gets 7 days of Pro. No card needed.</p>
      <div className="hero-actions">{install('cta')}</div>
    </div></section>
  </main>;
}
