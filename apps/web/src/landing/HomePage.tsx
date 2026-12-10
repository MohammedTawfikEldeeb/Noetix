import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import {
  ArrowRight, BookOpen, Check, CheckCircle2, ChevronDown, Crown, Download, FileText, Globe, Highlighter,
  Languages, ListVideo, MessageCircle, Play, Presentation, Puzzle, Rocket, Search, Send, Sparkles, Zap,
} from 'lucide-react';
import { YouTubeIcon } from '../shared';
import { ExportDemo, NotionLogo, ModelDemo, WebDemo, YouTubeDemo } from './mockups';
import { PdfDemo } from './PdfDemo';
import { SlidesDemo } from './SlidesDemo';
import { InstallButton } from './InstallButton';
import { CountUp, useAutoStep, useReveal, useSpotlight } from './motion';
import { localePath, t } from '../i18n';
import appIcon from '../../../../assets/n_icon_withoutbackground.png';
import '../landing.css';

const stagger = (i: number) => ({ '--i': i }) as CSSProperties;

export function Tile({ icon, title, children, art, wide, i = 0 }: { icon: ReactNode; title: ReactNode; children: ReactNode; art?: ReactNode; wide?: boolean; i?: number }) {
  return <article className={`lp-tile spot${wide ? ' wide' : ''}`} data-reveal style={stagger(i)}>
    {art && <div className="lp-art" aria-hidden="true">{art}</div>}
    <div className="lp-tile-copy"><span className="lp-tile-i">{icon}</span><h3>{title}</h3><p>{children}</p></div>
  </article>;
}

export function SectionHead({ kicker, title, lead, center }: { kicker: string; title: ReactNode; lead: string; center?: boolean }) {
  return <header className={`lp-head${center ? ' center' : ''}`} data-reveal><div className="section-kicker">{kicker}</div><h2>{title}</h2><p>{lead}</p></header>;
}

export const ART_POINTS = ['Compaction is inevitable', 'Triggers vary, often at 75%', 'Summarizing is the default'];
export const SCENE_POINTS = ['Compaction is inevitable', 'Triggers vary – often 75%', 'Summarizing is the default'];
export const EXPORT_CHECKS = ['Notion, Obsidian, Markdown (.md) and plain text (.txt)', 'Summary, Transcript, Notes, or Everything at once', 'Organized under Noetix › YouTube, Web Pages or PDFs', 'Obsidian notes get properties: title, tags, content_type, source_url', 'Notion gets a page per item with Highlights, Notes and Summary sub-pages', 'Exporting again with the same name replaces the previous export'];

/* ---- animated illustrations inside cards: real content, looping entrance ---- */
const ArtSummary = () => <div className="art-card art-sum">
  <div className="art-row"><span className="art-badge">Page brief</span><span className="art-faint">2 min read</span><span className="art-btns"><i>Regenerate</i><i>Copy</i></span></div>
  <b className="art-h mk-mark">Overview</b>
  <p className="art-in" style={stagger(0)} dir="auto">{t('Agents shrink a growing chat so it fits the model’s window: when it triggers, the common strategies, and how to lose less.')}</p>
  <ol>{ART_POINTS.map((point, n) => <li key={point} className="art-in" style={stagger(n + 1)} dir="auto"><em/>{t(point)}</li>)}</ol>
</div>;
const ArtHighlight = () => <div className="art-hl"><p dir="auto"><mark>{t('Highlight the line')}</mark> {t('that matters, keep the rest.')}</p><div className="art-hl-dots"><i className="blue"/><i className="yellow"/><i className="green"/><i className="pink"/><i className="purple"/><i className="orange"/><i className="red"/></div><span className="art-pill art-in" style={stagger(3)}><Check size={11}/> Saved to Highlights</span></div>;
const ArtNote = () => <div className="art-card art-note2">
  <div className="art-modes"><span className="on">Draft with AI</span><span>Write manually</span></div>
  <div className="art-note-body art-in" style={stagger(1)}><div className="art-row"><span className="art-time">02:15</span><span className="art-pill"><Check size={10}/> Saved automatically</span></div><p dir="auto"><b>{t('Main idea:')}</b> {t('compaction starts near 75% of the window, leaving room for the reply.')}</p></div>
</div>;
const ArtShrink = () => <div className="art-shrink2">
  <p className="art-long" dir="auto">{t('Most tools decide when to shrink the history, often once it reaches about 75% of the limit. The shrinking step itself is usually handled by the model, which writes a shorter version of the session.')}</p>
  <div className="art-short"><span className="art-badge"><Sparkles size={10}/> Selection summary</span><p dir="auto">{t('Tools compact at ~75% of the limit, and the model writes the summary.')}</p></div>
</div>;
const ArtChat = () => <div className="art-chat2">
  <div className="art-quote art-in" style={stagger(0)}><small>QUOTED PASSAGE</small><span dir="auto">{t('“…once it reaches about 75% of the limit.”')}</span></div>
  <span className="art-q art-in" style={stagger(1)} dir="auto">{t('Why 75% and not 100%?')}</span>
  <span className="art-a art-in" style={stagger(2)}><b>Noetix</b><span dir="auto">{t('Output also counts against the window, so tools keep a buffer for the reply.')}</span> <code>[03:55]</code></span>
</div>;

export const SCENES = [
  { icon: <Download size={18}/>, title: 'Add Noetix to Chrome', text: 'Pin it to the toolbar and click it on any page or PDF. The side panel opens next to what you are reading.' },
  { icon: <Sparkles size={18}/>, title: 'Get the summary', text: 'Noetix reads the article, the PDF or the video transcript and streams an overview with key takeaways.' },
  { icon: <Highlighter size={18}/>, title: 'Highlight and take notes', text: 'Select text for the toolbar, or use the menu on the YouTube player. Highlights and notes land in their tabs.' },
  { icon: <MessageCircle size={18}/>, title: 'Ask questions', text: 'Chat about the page, video or PDF. Answers cite timestamps or page numbers you can click.' },
  { icon: <FileText size={18}/>, title: 'Export it anywhere', text: 'One click sends summaries, transcripts and notes to Notion, Obsidian, Markdown or plain text.' },
];
const SCENE_TAB = ['Summary', 'Summary', 'Highlights', 'Chat', 'Summary'];

function Scene({ step }: { step: number }) {
  const sentence = t('Most tools compact the history once it reaches about 75% of the limit.');
  return <div className="lp-scene" aria-hidden="true" dir="ltr">
    <div className="sc-bar"><i/><i/><i/><span>learn.example.com/how-agents-remember</span><b className={`sc-pin${step === 0 ? ' glow' : ''}`}><img src={appIcon} alt=""/></b><Puzzle size={13}/></div>
    <div className="sc-body">
      <div className="sc-page">
        <small className="sc-site">LEARN.EXAMPLE.COM</small>
        <h4 dir="auto">{t('How AI agents remember long conversations')}</h4>
        <p dir="auto">{t('Every language model reads through a fixed-size context window. Once a conversation grows past it, something has to give.')}</p>
        <h5 dir="auto">{t('When does compaction happen?')}</h5>
        <div className="sc-target">
          {(step === 2 || step === 3) && <div className="sc-tool"><b><Sparkles size={9}/> Highlight</b><em className="b"/><em className="y on"/><em className="g"/><em className="p"/><span>Summarize</span><span>Note</span><span className={step === 3 ? 'on' : ''}>Ask</span></div>}
          <p dir="auto"><span className={step >= 2 ? 'sc-mark' : ''}>{sentence}</span> {t('The model then writes a shorter version.')}</p>
        </div>
        <p className="sc-dim" dir="auto">{t('Some systems keep a running notebook of key facts instead, which saves cost and time.')}</p>
      </div>
      <div className="sc-panel" key={step}>
        <div className="sc-tabs">{['Summary', 'Highlights', 'Notes', 'Chat'].map((t) => <span key={t} className={SCENE_TAB[step] === t ? 'on' : ''}>{t}</span>)}</div>
        {step === 0 && <div className="sc-empty"><img src={appIcon} alt=""/><b>Ready on this page</b><small>Create an AI summary of this page when you’re ready.</small><span>Summarize page</span></div>}
        {step === 1 && <div className="sc-card">
          <div className="sc-row"><em className="sc-kicker">Page brief</em><small>2 min read</small></div>
          <b className="sc-mark-title">Overview</b>
          <p className="sc-lead sc-in" style={stagger(0)} dir="auto">{t('Agents shrink a growing conversation so it fits the model’s token limit, and try to lose as little as possible.')}</p>
          <b className="sc-mark-title tone-1">Key takeaways</b>
          {SCENE_POINTS.map((point, n) => <div key={point} className="sc-take sc-in" style={stagger(n + 1)}><b/><span dir="auto">{t(point)}</span></div>)}
        </div>}
        {step === 2 && <>
          <div className="sc-head"><small>SAVED PASSAGES</small><b>Highlights <em>1</em></b></div>
          <div className="sc-hl sc-in" style={stagger(1)} dir="auto">“{sentence}”</div>
          <div className="sc-note sc-in" style={stagger(3)}><span className="sc-ok"><Check size={9}/> Saved automatically</span><p dir="auto"><b>{t('Note:')}</b> {t('compaction starts near 75% of the window.')}</p></div>
        </>}
        {step === 3 && <div className="sc-chat">
          <small className="sc-eyebrow">ASK ABOUT THIS PAGE</small>
          <div className="sc-quote sc-in" style={stagger(0)}><small>QUOTED PASSAGE</small><span dir="auto">{t('“…about 75% of the limit.”')}</span></div>
          <span className="sc-q sc-in" style={stagger(1)} dir="auto">{t('Why 75% and not 100%?')}</span>
          <span className="sc-a sc-in" style={stagger(3)}><b>Noetix</b><span dir="auto">{t('The reply also uses tokens, so tools keep a buffer below the limit.')}</span> <code>[03:55]</code></span>
          <div className="sc-input">Ask a question about this page… <Send size={11}/></div>
        </div>}
        {step === 4 && <div className="sc-card sc-exp">
          <small className="sc-eyebrow">EXPORT</small>
          <div className="sc-dgrid">{[['N', 'Notion', 'notion'], ['◈', 'Obsidian', 'obsidian'], ['M↓', 'Markdown', 'markdown'], ['Aa', 'Text', 'text']].map(([g, l, c]) => <span key={l} className={l === 'Obsidian' ? 'on' : ''}><b className={`mk-dest-i ${c}`}>{c === 'notion' ? <NotionLogo size={14}/> : g}</b>{l}</span>)}</div>
          <div className="sc-path">Noetix › Web Pages › {t('How AI agents…')}</div>
          <span className="sc-btn">Export to Obsidian</span>
          <span className="sc-done sc-in" style={stagger(4)}><Check size={11}/> Exported to Obsidian</span>
        </div>}
      </div>
    </div>
  </div>;
}

export const MARQUEE = [
  [<Sparkles size={14}/>, 'Page, video and PDF summaries'], [<Highlighter size={14}/>, 'Highlights in 7 colors'], [<FileText size={14}/>, 'PDF answers with page numbers'],
  [<MessageCircle size={14}/>, 'Chat with citations'], [<Search size={14}/>, 'Searchable transcripts'], [<Download size={14}/>, 'Notion · Obsidian · Markdown'],
  [<Languages size={14}/>, 'Arabic and 10+ languages'], [<Zap size={14}/>, '30+ AI models'],
] as const;

/** Headline figure per plan: summaries, the thing people actually count. `id` is the real
 *  plan id, so a click goes straight to that plan on the billing page, not a generic link.
 *  `icon` matches the order the real pricing cards use (Sparkles, Zap, Rocket, Crown), so the
 *  teaser reads as a compact version of the same card, not a different design. */
export const PLANS = [
  { id: 'free', name: 'Free', icon: Sparkles, summaries: 5, unit: 'summaries / week', line: 'Try it on everyday reading' },
  { id: 'starter', name: 'Starter', icon: Zap, summaries: 300, unit: 'summaries / month', line: 'Unlimited YouTube transcripts' },
  { id: 'pro', name: 'Pro', icon: Rocket, summaries: 1000, unit: 'summaries / month', line: 'Adds the advanced models', hot: true },
  { id: 'ultimate', name: 'Ultimate', icon: Crown, summaries: 4000, unit: 'summaries / month', line: 'The highest limits, every model tier' },
];

export const STYLES = [
  { icon: <Zap size={16}/>, title: 'Concise', badge: 'Quick read', text: 'The core idea and a handful of takeaways.' },
  { icon: <Sparkles size={16}/>, title: 'Deep dive', badge: 'Balanced', text: 'Full breakdown with evidence and nuance.' },
  { icon: <ListVideo size={16}/>, title: 'Timestamp walkthrough', badge: 'Most detail', text: 'Every section in order, following the transcript.' },
];
const LANGS = ['English', 'العربية', 'Español', 'Français', 'Deutsch', 'Português', 'हिन्दी', '日本語', '한국어', '中文'];

export const FAQ = [
  ['Does it work on every website?', 'Noetix works on web pages with readable text, on YouTube videos that have a transcript, and on PDFs. Some browser pages, like the Chrome Web Store, can’t be opened by extensions.'],
  ['Which PDFs can it read?', 'PDFs up to 150 MB. The Free plan covers documents of up to 50 pages; paid plans read up to 2,000. Paid plans and the Pro trial can also read scanned pages in the extension, up to a monthly allowance.'],
  ['Can I use a PDF from my computer?', 'Yes. Upload it straight into Noetix Reader without changing any browser setting. To open local files in Chrome’s own viewer instead, turn on “Allow access to file URLs” for Noetix.'],
  ['Where does my saved content go?', 'Highlights, notes and summaries are saved to your Noetix account after you sign in, and show up in your Library on this site. Exports go where you choose; Notion and Obsidian need to be connected first.'],
  ['What happens if I export twice?', 'Exporting again with the same name replaces the previous export, so you never end up with duplicates.'],
  ['How are the limits counted?', 'On the standard models, each plan gives you a number of summaries, chat messages, transcripts and note drafts, and you spend one each time you use it. The advanced and deep models spend premium credits instead, more for the stronger models. See the pricing page for the figures on each plan.'],
  ['Do you store my browsing or YouTube history?', 'No. Noetix only processes the page, video or PDF you open it on. It does not scan your browsing or YouTube history.'],
];

export function HomePage({ session }: { session: Session | null }) {
  const [style, setStyle] = useState(1);
  const [source, setSource] = useState<'youtube' | 'web-pages' | 'pdf'>('youtube');
  // A link to #youtube, #web-pages or #pdf opens that tab, then scrolls to it.
  useEffect(() => {
    const open = () => {
      const id = window.location.hash.slice(1);
      if (id === 'youtube' || id === 'web-pages' || id === 'pdf') {
        setSource(id);
        window.setTimeout(() => document.getElementById('sources')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
      }
    };
    open();
    window.addEventListener('hashchange', open);
    return () => window.removeEventListener('hashchange', open);
  }, []);
  const root = useRef<HTMLElement | null>(null);
  const [step, setStep, stepsRef] = useAutoStep(SCENES.length);
  useReveal(root, source);
  useSpotlight(root);


  // Only for visitors: someone signed in already has the trial, or has had it.
  const trialNote = !session && (
    <div className="lp-trial-note">
      <Sparkles size={15} aria-hidden="true"/>
      <span><b>{t('Free 7-day Pro trial')}</b> {t('when you sign up. Limited usage, no card needed.')}</span>
      <a href="/login">{t('Start free trial')} <ArrowRight size={14} aria-hidden="true"/></a>
    </div>
  );

  return <main className="lp" ref={root}>
    {/* ---------------- HERO ---------------- */}
    <section className="lp-hero">
      <div className="lp-blobs" aria-hidden="true"><i/><i/><i/></div>
      <div className="lp-grid-bg" aria-hidden="true"/>
      <div className="wrap lp-hero-inner">
        <div className="announcement lp-rise" style={stagger(0)}><Sparkles size={14}/> {t('AI summarizer and notes for YouTube, PDFs and web pages')}</div>
        <h1>{t('Read it. Watch it.')}<br/><span className="lp-shine">{t('Actually keep it.')}</span></h1>
        <p className="lp-rise" style={stagger(2)}>{t('Noetix lives in Chrome’s side panel. It summarizes articles, YouTube videos and PDFs, lets you highlight, take notes and ask questions, then sends it all to Notion, Obsidian or Markdown.')}</p>
        <div className="hero-actions lp-rise" style={stagger(3)}><InstallButton/><a className="button button-light hero-btn-secondary" href="#how-it-works"><span>{t('See how it works')}</span><ArrowRight size={16}/></a></div>
        {trialNote}
        <div className="lp-stage lp-stage-hero lp-rise" style={stagger(4)}>
          <div className="lp-float f1"><CheckCircle2 size={14}/> {t('Summary ready · 2 min read')}</div>
          <div className="lp-float f2"><i className="dot y"/> {t('Highlight saved')}</div>
          <div className="lp-float f3"><b>N</b> {t('Exported to Notion')}</div>
          <div className="lp-float f4"><MessageCircle size={14}/> {t('Answer cites')} <code>[03:55]</code></div>
          <div className="lp-stage-label">{t('Live demo · the real layout, try it')}</div>
          <WebDemo/>
        </div>
      </div>
    </section>

    <div className="lp-marquee" aria-label={t('What Noetix does')}><div className="lp-marquee-track">{[...MARQUEE, ...MARQUEE].map(([icon, label], n) => <span key={n} aria-hidden={n >= MARQUEE.length || undefined}>{icon}{t(label)}</span>)}</div></div>

    {/* ---------------- HOW IT WORKS ---------------- */}
    <section className="lp-section wrap" id="how-it-works">
      <div className="lp-how">
        <div>
          <SectionHead kicker={t('HOW IT WORKS')} title={t('From open tab to organized notes in five steps.')} lead={t('No setup and no copy-pasting. Click a step, or watch them play.')}/>
          <ol className="lp-timeline" ref={stepsRef}>{SCENES.map((s, n) => <li key={s.title} className={n === step ? 'on' : n < step ? 'done' : ''} data-reveal style={stagger(n)}>
            <button type="button" onClick={() => setStep(n)} aria-current={n === step || undefined}>
              <span className="lp-tl-i">{n < step ? <Check size={16}/> : s.icon}</span>
              <span className="lp-tl-copy"><b><em>0{n + 1}</em>{t(s.title)}</b><small><span>{t(s.text)}</span></small></span>
            </button>
            {n === step && <span className="lp-tl-progress" key={step}/>}
          </li>)}</ol>
        </div>
        <div className="lp-how-visual" data-reveal><Scene step={step}/></div>
      </div>
    </section>

    {/* ---------------- SOURCES: one section, three tabs ---------------- */}
    <section className="lp-section lp-sources" id="sources">
      <div className="wrap">
        <SectionHead center kicker={t('ONE SIDE PANEL, THREE SOURCES')} title={t('Works on what you already have open.')} lead={t('Pick a source to see what Noetix does with it.')}/>
        <div className="lp-tabs" role="tablist" aria-label={t('Choose a source')} data-reveal>
          {([['youtube', 'YouTube', <YouTubeIcon size={16} key="y"/>], ['web-pages', t('Web pages'), <Globe size={16} key="w"/>], ['pdf', t('PDFs'), <FileText size={16} key="p"/>]] as const).map(([id, label, icon]) => (
            <button key={id} type="button" role="tab" aria-selected={source === id} className={source === id ? 'on' : ''} onClick={() => setSource(id)}>{icon}{label}</button>
          ))}
        </div>
      </div>
    </section>
    {source === 'youtube' && <>
    <section className="lp-section lp-alt" id="youtube"><div className="wrap">
      <header className="lp-head center" data-reveal>
        <span className="lp-platform"><YouTubeIcon size={19}/><b>YouTube</b><i aria-hidden="true"/><em>youtube.com/watch</em></span>
        <h2>{t('Find the part of the video')} <span className="lp-u">{t('that matters.')}</span></h2>
        <p>{t('Open any video and a small Noetix button sits on the player. One click gives you the summary, a searchable transcript you can highlight, chat with citations, or a note captured at the exact second.')}</p>
      </header>
      <div className="lp-stage" data-reveal><div className="lp-stage-label"><YouTubeIcon size={12}/>{t('Live demo · hover the button on the video')}</div><YouTubeDemo/></div>
      <div className="lp-bento lp-bento-4">
        <Tile i={0} icon={<Play size={20}/>} title={t('On-video menu')}>{t('Summary, Transcript, Chat and Create note, one click from the player.')}</Tile>
        <Tile i={1} icon={<Search size={20}/>} title={t('Searchable transcript')}>{t('Timestamped sections you can search and filter by chapter. Click a time to jump.')}</Tile>
        <Tile i={2} icon={<FileText size={20}/>} title={t('Timestamped notes')}>{t('Draft from the nearby transcript with AI, or write your own. Saved with the time.')}</Tile>
        <Tile i={3} icon={<BookOpen size={20}/>} title={t('Chat with citations')}>{t('Answers cite timestamps you can click to check the exact moment.')}</Tile>
      </div>
      <div className="lp-center" data-reveal><a className="button button-light" href={localePath('/youtube-summarizer')}>{t('More about the YouTube summarizer')}<ArrowRight size={15}/></a></div>
    </div></section>

    </>}
    {source === 'web-pages' && <>
    {/* ---------------- WEB PAGES ---------------- */}
    <section className="lp-section wrap" id="web-pages">
      <SectionHead kicker={t('ON ANY WEB PAGE')} title={<>{t('Summarize the page, then')} <span className="lp-u">{t('keep what matters.')}</span></>} lead={t('Four tabs keep everything about a page in one place. Select any text and a small toolbar appears, the same way it does on a video.')}/>
      <div className="lp-bento">
        <Tile i={0} wide icon={<Sparkles size={20}/>} title={t('Page summary')} art={<ArtSummary/>}>{t('A short overview and the key takeaways, with an estimated reading time. Regenerate it, copy it, and choose how detailed it should be.')}</Tile>
        <Tile i={1} icon={<Highlighter size={20}/>} title={t('Highlights in seven colors')} art={<ArtHighlight/>}>{t('Blue, yellow, green, pink, purple, orange or red. Every passage is saved in the Highlights tab with its color.')}</Tile>
        <Tile i={2} icon={<FileText size={20}/>} title={t('Notes from a selection')} art={<ArtNote/>}>{t('Draft a note with AI or write it yourself. Notes save automatically and stay editable.')}</Tile>
        <Tile i={3} icon={<Search size={20}/>} title={t('Summarize a selection')} art={<ArtShrink/>}>{t('Not the whole page? Summarize just the paragraph you selected.')}</Tile>
        <Tile i={4} icon={<MessageCircle size={20}/>} title={t('Ask about this page')} art={<ArtChat/>}>{t('Press Ask and the passage is quoted into chat, so answers stay tied to what you read.')}</Tile>
      </div>
      <div className="lp-center" data-reveal><a className="button button-light" href={localePath('/web-page-summarizer')}>{t('More about the web page summarizer')}<ArrowRight size={15}/></a></div>
    </section>

    </>}
    {source === 'pdf' && <>
    {/* ---------------- PDF ---------------- */}
    <section className="lp-section lp-alt" id="pdf"><div className="wrap">
      <SectionHead center kicker={t('NEW · PDF READER')} title={<>{t('Question a PDF, then jump to')} <span className="lp-u">{t('the page that answers.')}</span></>} lead={t('The same four tabs work on a PDF. In Noetix Reader you highlight straight on the page, and every page number in a summary or an answer takes you there.')}/>
      <div className="lp-stage" data-reveal><div className="lp-stage-label">{t('Live demo · highlight a line, then press a page number')}</div><PdfDemo/></div>
      <div className="lp-bento lp-bento-4">
        <Tile i={0} icon={<FileText size={20}/>} title={t('Open or upload')}>{t('Open a PDF from the web, or drop a file from your computer into Noetix Reader.')}</Tile>
        <Tile i={1} icon={<Highlighter size={20}/>} title={t('Highlight on the page')}>{t('Seven colors, painted on the document itself and kept in the Highlights tab.')}</Tile>
        <Tile i={2} icon={<MessageCircle size={20}/>} title={t('Answers cite pages')}>{t('Click a page reference to check the source. Select a passage to ask about exactly that.')}</Tile>
        <Tile i={3} icon={<BookOpen size={20}/>} title={t('Long documents')}>{t('Read section by section, with deep Q&A across as many as 2,000 pages on paid plans.')}</Tile>
      </div>
      <p className="lp-pdf-note">{t('Paid plans and the Pro trial can read scanned pages in the extension. The Free plan covers PDFs of up to 50 pages with selectable text.')}</p>
      <div className="lp-center" data-reveal><a className="button button-light" href={localePath('/pdf-summarizer')}>{t('More about the PDF summarizer')}<ArrowRight size={15}/></a></div>
    </div></section>

    </>}

    {/* ---------------- SLIDES ---------------- */}
    <section className="lp-section wrap" id="slides">
      <SectionHead kicker={t('NEW · SLIDES')} title={<>{t('Turn anything you read or watch into')} <span className="lp-u">{t('slides.')}</span></>} lead={t('Make a deck from a YouTube video, a web page or a PDF in one click. Pick a style, edit every word, then present it or export it.')}/>
      <div className="lp-stage" data-reveal><div className="lp-stage-label">{t('Live demo · ten themes, any language')}</div><SlidesDemo/></div>
      <div className="lp-bento lp-bento-4">
        <Tile i={0} icon={<Presentation size={20}/>} title={t('Ten styles')}>{t('From a clean white to a dark terminal, in English, Arabic and more.')}</Tile>
        <Tile i={1} icon={<ListVideo size={20}/>} title={t('Long sources are read in parts')}>{t('Big videos and PDFs work too: Noetix reads them part by part before it writes the slides.')}</Tile>
        <Tile i={2} icon={<FileText size={20}/>} title={t('Edit every word')}>{t('Change any slide in your library, rewrite one with AI, or hide the Noetix name tag.')}</Tile>
        <Tile i={3} icon={<Download size={20}/>} title={t('Export PDF or PowerPoint')}>{t('Timestamp links stay clickable, and the Noetix tag links back to noetixhub.com.')}</Tile>
      </div>
    </section>

    {/* ---------------- STATS ---------------- */}
    <section className="wrap"><div className="lp-stats" data-reveal>
      <div><strong><CountUp to={7}/></strong><span>{t('highlight colors')}</span></div>
      <div><strong><CountUp to={4}/></strong><span>{t('export destinations')}</span></div>
      <div><strong><CountUp to={30} suffix="+"/></strong><span>{t('AI models to choose from')}</span></div>
      <div><strong><CountUp to={10} suffix="+"/></strong><span>{t('output languages')}</span></div>
    </div></section>

    {/* ---------------- EXPORT ---------------- */}
    <section className="lp-section" id="export"><div className="wrap">
      <div className="lp-export-top">
        <SectionHead kicker={t('EXPORT')} title={t('Send it to the tools you already use.')} lead={t('Choose a destination and what to include. Noetix keeps a tidy folder structure and never duplicates an export.')}/>
        <div className="lp-flow" data-reveal aria-hidden="true" dir="ltr">
          <div className="lp-flow-col">{['Summary', 'Transcript', 'Notes'].map((s, n) => <span key={s} className="lp-flow-src" style={stagger(n)}><FileText size={13}/>{s}</span>)}</div>
          <div className="lp-flow-wire l"><i/><i/><i/></div>
          <div className="lp-flow-hub"><img src={appIcon} alt=""/></div>
          <div className="lp-flow-wire r"><i/><i/><i/><i/></div>
          <div className="lp-flow-col">{[['N', 'Notion', 'notion'], ['◈', 'Obsidian', 'obsidian'], ['M↓', 'Markdown', 'markdown'], ['Aa', 'Text', 'text']].map(([g, l, c], n) => <span key={l} className="lp-flow-dst" style={stagger(n)}><b className={`mk-dest-i ${c}`}>{c === 'notion' ? <NotionLogo size={14}/> : g}</b>{l}</span>)}</div>
        </div>
      </div>
      <div className="lp-stage" data-reveal><div className="lp-stage-label">{t('Live demo · switch destination and contents')}</div><ExportDemo/></div>
      <ul className="lp-checks">
        {EXPORT_CHECKS.map((item, n) => <li key={item} data-reveal style={stagger(n)}><Check size={15}/>{t(item)}</li>)}
      </ul>
      <div className="lp-center" data-reveal><a className="button button-light" href={localePath('/notion-obsidian-export')}>{t('More about Notion and Obsidian export')}<ArrowRight size={15}/></a></div>
    </div></section>

    {/* ---------------- PERSONALISE + MODELS ---------------- */}
    <section className="lp-section lp-alt" id="personalise"><div className="wrap">
      <SectionHead kicker={t('MAKE IT YOURS')} title={t('Your style, your language, your model.')} lead={t('Set how detailed summaries are, which language they are written in, and which AI model answers. Change it any time.')}/>
      <div className="lp-pers">
        <div className="lp-card-col spot" data-reveal style={stagger(0)}><span className="mk-label">{t('Summary style')}</span>
          <div className="lp-styles">{STYLES.map((s, n) => <button key={s.title} type="button" className={n === style ? 'on' : ''} onClick={() => setStyle(n)}><span className="lp-style-i">{s.icon}</span><span><b>{t(s.title)}</b><small><span>{t(s.text)}</span></small></span><em>{t(s.badge)}</em></button>)}</div></div>
        <div className="lp-card-col spot" data-reveal style={stagger(1)}><span className="mk-label">{t('Output language')}</span>
          <div className="lp-langs">{LANGS.map((l, n) => <span key={l} style={stagger(n)}>{l}</span>)}</div><small className="lp-muted">{t('Plus Auto-detect, so Noetix answers in the language of the page.')}</small></div>
        <div className="lp-card-col lp-model-col spot" data-reveal style={stagger(2)}><span className="mk-label">{t('AI model and what is left')}</span><ModelDemo/></div>
      </div>
    </div></section>

    {/* ---------------- PLANS ---------------- */}
    <section className="lp-section wrap" id="plans">
      <SectionHead center kicker={t('PLANS')} title={t('Start free. Upgrade when you need more.')} lead={t('New accounts start with a free 7-day Pro trial, with limited usage and no card. After that, each plan gives you a plain number of summaries, chat messages and transcripts, and every plan exports to Markdown, Obsidian and Notion.')}/>
      {/* Each card goes straight to its plan on the billing page, not a generic pricing link,
          so a click is one step from paying rather than just another brief overview. A compact
          version of the real plan card: same icon, a headline figure in place of the price, and
          the same "see the full plan" cue in place of the checkout button. */}
      <ul className="lp-plans">{PLANS.map((p, n) => {
        const Icon = p.icon;
        return (
          <li key={p.name} data-reveal style={stagger(n)}>
            <a className={`spot${p.hot ? ' hot' : ''}`} href={`/account/billing?plan=${p.id}`} aria-label={t('{name} plan: see details and choose', { name: p.name })}>
              {p.hot && <em>{t('Popular')}</em>}
              <span className="lp-plan-icon"><Icon size={15}/></span>
              <b>{p.name}</b>
              <strong>{p.summaries ? <CountUp to={p.summaries}/> : t('Unlimited')}</strong>
              <small>{t(p.unit)}</small>
              <span className="lp-plan-line">{t(p.line)}</span>
              <span className="lp-plan-more">{t('See full plan details')}<ArrowRight size={12}/></span>
            </a>
          </li>
        );
      })}</ul>
      <div className="lp-center" data-reveal><a className="button button-primary" href={localePath('/pricing')}>{t('Compare plans and prices')}<ArrowRight size={15}/></a></div>
    </section>

    {/* ---------------- FAQ ---------------- */}
    <section className="lp-section lp-alt" id="faq"><div className="wrap lp-faq">
      <SectionHead kicker={t('FAQ')} title={t('Questions, answered.')} lead={t('Everything you need to know before you start. Still unsure? Install it and try one page.')}/>
      <div className="faq-list" data-reveal>{FAQ.map(([q, a]) => <details key={q}><summary>{t(q!)}<ChevronDown/></summary><p>{t(a!)}</p></details>)}</div>
    </div></section>

    <section className="wrap"><div className="lp-cta" data-reveal>
      <div className="lp-blobs" aria-hidden="true"><i/><i/></div>
      <span className="section-kicker">{t('UNDERSTAND MORE. REMEMBER BETTER.')}</span>
      <h2>{t('Keep the ideas that matter.')}</h2>
      <p>{t('Open any article, video or PDF and see what you can take away.')}</p>
      <div className="hero-actions"><InstallButton location="footer"/><a className="button button-light hero-btn-secondary" href={localePath('/pricing')}><span>{t('See pricing')}</span><ArrowRight size={16}/></a></div>
      {trialNote}
      <div className="lp-cta-pills"><span><Globe size={13}/> {t('Any web page')}</span><span><Play size={13}/> YouTube</span><span><FileText size={13}/> {t('PDFs')}</span><span><Download size={13}/> Notion · Obsidian · Markdown</span></div>
    </div></section>
  </main>;
}
