// The five store images (1280×800) plus the promo tiles. Every panel and slide inside is the real
// component (an iframe of ?panel=… or the real SlideFrame), not a drawing of one.
import '@fontsource-variable/caveat';
import type { CSSProperties, ReactNode } from 'react';
import { LogoMark } from '../components/Logo';
import { MARKS } from '../components/ExportDialog';
import { SlideFrame } from '../slides/SlideFrame';
import { IconCards, IconQuiz, IconSlides, IconSummary } from '../components/icons';
import { DECK } from './data';
import lecture from './lecture.png';

function Panel({ q, w, h, scale = 1, style, className = '' }: { q: string; w: number; h: number; scale?: number; style?: CSSProperties; className?: string }) {
  return (
    <div className={`c-panel ${className}`} style={{ width: w * scale, height: h * scale, ...style }}>
      <iframe title={q} src={`/shots.html?${q}`} style={{ width: w, height: h, transform: `scale(${scale})` }} />
    </div>
  );
}

function Brand({ dark = false }: { dark?: boolean }) {
  return (
    <div className={`c-brand${dark ? ' dark' : ''}`}>
      <LogoMark size={30} /><span>noetix<i>.</i></span>
    </div>
  );
}

function Note({ children, style, arrow }: { children: ReactNode; style: CSSProperties; arrow?: 'down-left' | 'down-right' | 'left' | 'right' | 'up-left' }) {
  return (
    <div className={`c-note ${arrow ?? ''}`} style={style}>
      <span>{children}</span>
      {arrow && (
        <svg width="70" height="54" viewBox="0 0 70 54" aria-hidden="true">
          <path d="M6 6 C 30 4, 52 18, 60 44" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />
          <path d="M50 38 L 60 46 L 64 34" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
    </div>
  );
}

/** 1 · Hero: the extension docked beside a lecture on YouTube. */
function Hero() {
  const web = new URLSearchParams(location.search).get('web') === '1';
  return (
    <div className="c c-hero">
      <div className="c-glow a" /><div className="c-glow b" />
      <div className="c-left">
        <Brand dark />
        <span className="c-eyebrow">{web ? 'noetixhub.com · works in any browser' : 'For YouTube, PDFs and the web'}</span>
        <h1>Watch less.<br /><em>Learn</em> more.</h1>
        <p>{web ? 'Paste a YouTube link or drop in a PDF. Noetix turns it into a summary you can click through, second by second.' : 'Noetix opens beside any lecture and turns it into a summary you can click through, second by second.'}</p>
        <div className="c-feats">
          <span><IconSummary size={15} />Summary</span><span><IconQuiz size={15} />Quiz</span>
          <span><IconCards size={15} />Flashcards</span><span><IconSlides size={15} />Slides</span>
        </div>
      </div>
      <div className="c-browser">
        <div className="c-bar">
          <i /><i /><i />
          <span className="c-url">{web ? 'noetixhub.com/youtube/neural-networks-lecture-3' : 'youtube.com/watch?v=neural-networks-lecture-3'}</span>
          {!web && <span className="c-ext"><LogoMark size={16} /></span>}
        </div>
        <div className="c-browser-body">
          <div className="c-video">
            <div className="c-player">
              <img src={lecture} alt="" />
              <div className="c-progress"><b style={{ width: '38%' }} /></div>
              <span className="c-time">6:08 / 16:24</span>
            </div>
            <h4>How Neural Networks Learn · Deep Learning, Lecture 3</h4>
            <small>Open Course · 1.2M views</small>
          </div>
          <Panel q="panel=summary" w={420} h={760} scale={0.86} className="docked" />
        </div>
      </div>
      <div className="c-chat">
        <span className="q">Why does gradient descent take small steps?</span>
        <span className="a"><b><LogoMark size={14} />Noetix</b>A big step can jump past the lowest point and make the loss worse, so it moves a little at a time.<span className="ts">11:42</span></span>
      </div>
      <Note style={{ left: 262, top: 600, color: '#ffd8b8' }} arrow="right">ask anything<br />about the video</Note>
    </div>
  );
}

/** 2 · Quiz: a tilted panel and a score that pops. */
function QuizShot() {
  return (
    <div className="c c-quiz">
      <div className="c-dots" />
      <div className="c-left">
        <Brand />
        <span className="c-eyebrow blue">Quizzes</span>
        <h1>Did it <em>stick?</em></h1>
        <p>A quiz from the video in seconds. Every answer is checked, explained, and linked to the moment it came from.</p>
        <div className="c-seg"><span>5</span><span className="on">10</span><span>15</span><small>questions · easy, medium or hard</small></div>
      </div>
      <Panel q="panel=quiz" w={430} h={620} className="tilt-r" style={{ left: 640, top: 110 }} />
      <div className="c-score">
        <div className="c-ring"><b>4/5</b><small>correct</small></div>
        <span>Best score so far</span>
      </div>
      <div className="c-sticker" style={{ left: 560, top: 70 }}>✓ Correct</div>
      <Note style={{ left: 470, top: 560, color: '#1f5ff3' }} arrow="right">see where<br />it was said</Note>
    </div>
  );
}

/** 3 · Flashcards on brand blue, with the review schedule drawn out. */
function CardsShot() {
  return (
    <div className="c c-cards">
      <div className="c-grid" />
      <div className="c-left">
        <Brand dark />
        <span className="c-eyebrow light">Flashcards</span>
        <h1>Cards that know when you’ll <em>forget.</em></h1>
        <p>Rate each card and Noetix brings it back right before it slips away.</p>
      </div>
      <Panel q="panel=cards" w={440} h={500} scale={1.14} className="float" style={{ left: 668, top: 112 }} />
      <div className="c-sched">
        <div><span className="dot again" />Again<b>in 1 min</b></div>
        <div><span className="dot hard" />Hard<b>in 10 min</b></div>
        <div><span className="dot good" />Good<b>tomorrow</b></div>
        <div><span className="dot easy" />Easy<b>in 4 days</b></div>
      </div>
    </div>
  );
}

/** 4 · Slides: a fan of real slides in four themes. */
function SlidesShot() {
  const fan: { i: number; theme: 'aurora' | 'editorial' | 'sunset' | 'swiss'; style: CSSProperties }[] = [
    { i: 4, theme: 'swiss', style: { left: 600, top: 70, transform: 'rotate(7deg)' } },
    { i: 3, theme: 'sunset', style: { left: 500, top: 210, transform: 'rotate(-5deg)' } },
    { i: 1, theme: 'editorial', style: { left: 670, top: 330, transform: 'rotate(3deg)' } },
    { i: 0, theme: 'aurora', style: { left: 530, top: 440, transform: 'rotate(-2deg)' } },
  ];
  return (
    <div className="c c-slides">
      <div className="c-glow c" />
      <div className="c-left">
        <Brand dark />
        <span className="c-eyebrow">Slides</span>
        <h1>A lecture in.<br />A <em>deck</em> out.</h1>
        <p>Pick a theme and Noetix writes the slides. Edit any line, then download PowerPoint or PDF.</p>
        <div className="c-chips dark"><span>10 themes</span><span>.pptx</span><span>.pdf</span><span>Any language</span></div>
      </div>
      {fan.map((f) => (
        <div key={f.theme} className="c-slide" style={f.style}>
          <SlideFrame deck={DECK} index={f.i} width={560} theme={f.theme} />
          <span className="c-slide-tag">{f.theme}</span>
        </div>
      ))}
    </div>
  );
}

/** 5 · Languages and export: Arabic, read right to left, then out to your tools. */
function WorldShot() {
  const langs = ['العربية', 'English', 'Español', 'Français', 'Deutsch', 'Português', 'हिन्दी', '日本語', '한국어', '中文'];
  const dests: { id: 'notion' | 'obsidian' | 'word' | 'pdf' | 'markdown'; name: string }[] = [
    { id: 'notion', name: 'Notion' }, { id: 'obsidian', name: 'Obsidian' }, { id: 'word', name: 'Word' }, { id: 'pdf', name: 'PDF' }, { id: 'markdown', name: 'Markdown' },
  ];
  return (
    <div className="c c-world">
      <div className="c-glow d" />
      <Panel q="panel=summary&lang=ar" w={420} h={700} className="tilt-l" style={{ left: 70, top: 70 }} />
      <div className="c-right">
        <span className="c-eyebrow blue">10 languages · 5 export targets</span>
        <h1>Your <em>language.</em><br />Your tools.</h1>
        <p>Study in Arabic, Spanish, Japanese and seven more, right to left where it should be. Then send it all where you keep your notes.</p>
        <div className="c-langs">{langs.map((l, i) => <span key={l} className={i === 0 ? 'on' : ''}>{l}</span>)}</div>
        <div className="c-dests">
          {dests.map((d) => <span key={d.id}><i>{MARKS[d.id]}</i>{d.name}</span>)}
        </div>
        <div className="c-gift">Start free · 100 credits on sign-up</div>
      </div>
    </div>
  );
}

/** Small promo tile, 440×280. */
function PromoSmall() {
  return (
    <div className="c c-promo-s">
      <div className="c-glow a" />
      <Brand dark />
      <h2>Turn any video into a <em>study set.</em></h2>
      <div className="c-feats"><span>Summary</span><span>Quiz</span><span>Cards</span><span>Slides</span></div>
    </div>
  );
}

/** Marquee, 1400×560. */
function Marquee() {
  return (
    <div className="c c-marquee">
      <div className="c-glow a" /><div className="c-glow b" />
      <div className="c-left">
        <Brand dark />
        <h1>Watch less.<br /><em>Learn</em> more.</h1>
        <p>Summaries, quizzes, flashcards and slides from YouTube, PDFs and the web.</p>
      </div>
      <Panel q="panel=summary" w={420} h={640} scale={0.78} className="tilt-r" style={{ left: 760, top: 40 }} />
      <Panel q="panel=quiz" w={430} h={520} scale={0.78} className="tilt-l" style={{ left: 1060, top: 120 }} />
    </div>
  );
}

export function Composition({ shot, promo }: { shot: string; promo: string | null }) {
  if (promo === 'small') return <PromoSmall />;
  if (promo === 'marquee') return <Marquee />;
  return shot === '2' ? <QuizShot /> : shot === '3' ? <CardsShot /> : shot === '4' ? <SlidesShot /> : shot === '5' ? <WorldShot /> : <Hero />;
}
