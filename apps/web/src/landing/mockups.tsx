import { useMemo, useState, type ReactNode } from 'react';
import {
  Highlighter,
  ArrowUpRight, BookOpen, Captions, Check, ChevronUp, Download, Ellipsis, FileText, ListPlus, Lock,
  Maximize, MessageCircle, Pencil, PictureInPicture2, Play, RectangleHorizontal, Search, Send,
  Settings, Share2, SkipForward, SlidersHorizontal, Sparkles, ThumbsDown, ThumbsUp, Trash2,
  Volume2, X,
} from 'lucide-react';
import { YouTubeIcon } from '../shared';
import { localePath, t } from '../i18n';
import wordmark from '../../../../assets/fullword_notix_withoutbackground.png';
import appIcon from '../../../../assets/n_icon_withoutbackground.png';

/* ------------------------------------------------------------------ */
/* Small building blocks that mirror the real extension UI             */
/* ------------------------------------------------------------------ */

export type Color = 'blue' | 'yellow' | 'green' | 'pink' | 'purple' | 'orange' | 'red';
const COLORS: Color[] = ['blue', 'yellow', 'green', 'pink', 'purple', 'orange', 'red'];

export function ModelChip({ name = 'Claude Sonnet 5.5', left = '42 left', auto = true, open = false, onClick }: { name?: string; left?: string; auto?: boolean; open?: boolean; onClick?: () => void }) {
  return <button type="button" className={`mk-chip${open ? ' open' : ''}`} onClick={onClick} aria-expanded={open}>
    <Sparkles size={12}/><span className="mk-chip-name">{name}</span>{auto && <span className="mk-chip-auto">Auto</span>}<span className="mk-chip-left">{left}</span><ChevronUp size={12} className="mk-chip-caret"/>
  </button>;
}

export function Panel({ tabs, tab, onTab, children, chip, height = 470 }: { tabs: { id: string; label: string }[]; tab: string; onTab: (id: string) => void; children: ReactNode; chip?: ReactNode; height?: number }) {
  return <div className="mk-panel">
    <div className="mk-panel-top"><img src={wordmark} alt="Noetix"/><div className="mk-panel-icons"><Download size={15}/><SlidersHorizontal size={15}/><span className="mk-avatar">M</span></div></div>
    <div className="mk-tabs" role="tablist">{tabs.map((t) => <button key={t.id} role="tab" type="button" aria-selected={t.id === tab} className={t.id === tab ? 'on' : ''} onClick={() => onTab(t.id)}>{t.label}</button>)}</div>
    <div className="mk-panel-body" style={{ height }}>{children}</div>
    <div className="mk-panel-foot">{chip ?? <ModelChip/>}<span>© 2026 Noetix</span></div>
  </div>;
}

/** A summary the way the side panel shows it: a brief line, marked headings, one slip per point. */
function SummaryBlock({ badge, minutes, overview, takeaways, extra }: { badge: string; minutes: number; overview: string; takeaways: string[]; extra?: ReactNode }) {
  return <div className="mk-brief">
    <div className="mk-brief-bar"><span className="mk-kicker">{badge}</span><small>{minutes} min read</small></div>
    {extra}
    <h4 className="mk-mark">Overview</h4><p className="mk-lead">{overview}</p>
    <h4 className="mk-mark tone-1">Key takeaways</h4>
    {takeaways.map((t) => { const [a, ...b] = t.split(' – '); return <div key={t} className="mk-slip"><i/><p><b>{a}</b>{b.length ? ` – ${b.join(' – ')}` : ''}</p></div>; })}
  </div>;
}

function Bubble({ who, children }: { who: 'you' | 'ai'; children: ReactNode }) {
  return <div className={`mk-bubble ${who}`}>{who === 'ai' && <span className="mk-bubble-who">Noetix</span>}{children}</div>;
}

function Cite({ time, onClick }: { time: string; onClick?: () => void }) {
  return <button type="button" className="mk-cite" onClick={onClick}>{time}</button>;
}

function Empty({ icon, text }: { icon: ReactNode; text: string }) {
  return <div className="mk-empty">{icon}<p>{text}</p></div>;
}

/* ------------------------------------------------------------------ */
/* 1. Web page demo: select text → toolbar → panel                     */
/* ------------------------------------------------------------------ */

interface HL { id: number; text: string; color: Color }
interface Note { id: number; text: string; time?: string }

export const SENTENCE = 'Most tools decide when to shrink the history, often once it reaches about 75% of the limit.';

export function WebDemo() {
  const [tab, setTab] = useState('summary');
  const [color, setColor] = useState<Color>('yellow');
  const [marked, setMarked] = useState<Color | null>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const [asked, setAsked] = useState(false);
  const [quick, setQuick] = useState(false);

  const hlList: HL[] = marked ? [{ id: 1, text: t(SENTENCE), color: marked }] : [];
  const mark = (c: Color) => { setColor(c); setMarked(c); setTab('highlights'); };

  return <div className="mk-demo" dir="ltr">
    <div className="mk-browser">
      <div className="mk-browser-bar"><i/><i/><i/><span>learn.example.com/how-agents-remember</span></div>
      <article className="mk-article">
        <small>LEARN.EXAMPLE.COM</small>
        <h3>{t('How AI agents remember long conversations')}</h3>
        <p>{t('Every language model reads through a fixed-size context window. Once a conversation grows past it, something has to give.')}</p>
        <h5>{t('When does compaction happen?')}</h5>
        <div className="mk-sel-wrap">
          <div className="mk-toolbar" role="toolbar" aria-label="Selection toolbar (demo)">
            <button type="button" className="mk-tb-main" onClick={() => mark(color)}><Sparkles size={12}/> Highlight</button>
            <span className="mk-dots">{COLORS.map((c) => <button key={c} type="button" aria-label={`Highlight ${c}`} className={`mk-dot ${c}${color === c ? ' on' : ''}`} onClick={() => mark(c)}/>)}</span>
            <button type="button" onClick={() => { setQuick(true); setTab('summary'); }}><Sparkles size={12}/> Summarize</button>
            <button type="button" onClick={() => { setNotes([{ id: 1, text: t('Compaction usually starts around 75% of the window.') }]); setTab('notes'); }}><FileText size={12}/> Note</button>
            <button type="button" onClick={() => { setAsked(true); setTab('chat'); }}><MessageCircle size={12}/> Ask</button>
          </div>
          <p className="mk-sel-p"><span className={marked ? `mk-hl ${marked}` : 'mk-selected'}>{t(SENTENCE)}</span> {t('The shrinking step itself is usually handled by the model.')}</p>
        </div>
        <p className="mk-dim">{t('Some systems keep a running notebook of key facts instead, which saves cost and time.')}</p>
      </article>
      <div className="mk-hint"><span className="mk-pulse"/> {t('Try it: click a color, Summarize, Note or Ask')}</div>
    </div>

    <Panel tab={tab} onTab={setTab} tabs={[{ id: 'summary', label: 'Summary' }, { id: 'highlights', label: 'Highlights' }, { id: 'notes', label: 'Notes' }, { id: 'chat', label: 'Chat' }]}>
      {tab === 'summary' && <SummaryBlock badge="Page brief" minutes={2}
        extra={quick && <div className="mk-card mk-quote"><span className="mk-eyebrow">SELECTION SUMMARY</span><p className="mk-p">{t('Tools usually compact history when it hits roughly three quarters of the model’s limit.')}</p></div>}
        overview={t('The article explains how agents shrink a growing conversation so it fits the model’s token limit: when it triggers, common strategies, and how to limit information loss.')}
        takeaways={[t('Compaction is inevitable – long chats must be reduced to fit the window.'), t('Triggers vary – often a threshold such as 75% of the limit.'), t('Summarizing is the default – the model writes a shorter version of the session.')]}/>}
      {tab === 'highlights' && <div className="mk-stack"><h4 className="mk-mark">Highlights {hlList.length}</h4>
        {hlList.length === 0 ? <Empty icon={<BookOpen size={20}/>} text="Select a passage on the webpage and choose a highlight color."/> :
          hlList.map((h) => <div key={h.id} className={`mk-saved ${h.color}`}><p><mark>{h.text}</mark></p><button type="button" aria-label="Remove highlight" onClick={() => setMarked(null)}><Trash2 size={13}/></button></div>)}</div>}
      {tab === 'notes' && <div className="mk-stack"><h4 className="mk-mark">Notes {notes.length}</h4>
        {notes.length === 0 ? <Empty icon={<FileText size={20}/>} text="Select text on the webpage to draft an AI note, or write one manually."/> :
          notes.map((n) => <div key={n.id} className="mk-note"><span className="mk-saved-tag"><Check size={11}/> Saved automatically</span><p>{n.text}</p><div className="mk-row between"><button className="mk-ghost" type="button"><Pencil size={12}/> Edit</button><Trash2 size={13} className="mk-faint"/></div></div>)}</div>}
      {tab === 'chat' && <div className="mk-stack"><span className="mk-eyebrow">ASK ABOUT THIS PAGE</span>
        {asked && <div className="mk-thread"><div className="mk-card mk-quote"><span className="mk-eyebrow">QUOTED PASSAGE</span><p className="mk-p">“{t(SENTENCE)}”</p></div><Bubble who="you">{t('Why 75% and not 100%?')}</Bubble><Bubble who="ai">{t('Output tokens also count against the window, so tools keep a buffer. Compacting at about 75% leaves room for the next reply.')}</Bubble></div>}
        {!asked && <Empty icon={<MessageCircle size={20}/>} text="Select a passage and press Ask, or type a question below."/>}
        <div className="mk-input"><span>Ask a question about this page…</span><Send size={14}/></div></div>}
    </Panel>
  </div>;
}

/* ------------------------------------------------------------------ */
/* 2. YouTube demo                                                     */
/* ------------------------------------------------------------------ */

export const SEGMENTS = [
  { t: 15, label: '00:15', text: 'Today we look at how attention lets a model decide which words matter most.' },
  { t: 135, label: '02:15', text: 'Self-attention compares every token with every other token to build context.' },
  { t: 520, label: '08:40', text: 'Each transformer block adds feed-forward layers that behave like a memory.' },
  { t: 965, label: '16:05', text: 'At inference time, a key-value cache avoids recomputing earlier tokens.' },
  { t: 1290, label: '21:30', text: 'The trade-off is latency against quality, and it depends on the task.' },
];
const DURATION = 1455;
const fmt = (s: number) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export const QUESTIONS = [
  { q: 'What is self-attention?', a: 'Every token is compared with every other token so the model can weigh which words matter for the current one.', cites: ['02:15'] },
  { q: 'Why is a KV cache useful?', a: 'It stores earlier keys and values so each new token does not recompute the whole history, which lowers latency.', cites: ['16:05'] },
];

export function YouTubeDemo() {
  const [tab, setTab] = useState('summary');
  const [menu, setMenu] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);
  const [noteMode, setNoteMode] = useState<'ai' | 'manual'>('ai');
  const [time, setTime] = useState(0);
  const [query, setQuery] = useState('');
  const [notes, setNotes] = useState<Note[]>([{ id: 1, time: '02:15', text: t('Main idea: self-attention compares every token with every other token. Useful detail: this is why context length is costly.') }]);
  const [answers, setAnswers] = useState<number[]>([]);
  const [marked, setMarked] = useState<number[]>([135]);

  const shown = useMemo(() => SEGMENTS.filter((s) => t(s.text).toLowerCase().includes(query.trim().toLowerCase())), [query]);
  const jump = (s: number) => setTime(s);
  const act = (id: string) => { if (id === 'note') { setNoteOpen(true); setMenu(false); return; } setTab(id); setNoteOpen(false); };
  const addNote = () => {
    setNotes((n) => [...n, { id: n.length + 1, time: fmt(time), text: noteMode === 'ai' ? t('Main idea: a KV cache keeps earlier computation so generation stays fast. Useful detail: this trades memory for speed.') : t('My note: revisit this part before the exam.') }]);
    setNoteOpen(false); setMenu(false); setTab('notes');
  };

  return <div className="mk-demo mk-demo-yt" dir="ltr">
    <div className="mk-browser">
      <div className="mk-browser-bar"><i/><i/><i/><span>youtube.com/watch?v=3jL8z1d0XkM</span></div>
      {/* The YouTube page itself is not translated; only what Noetix writes beside it is. */}
      <div className="mk-yt-top"><YouTubeIcon size={14}/><span className="mk-yt-search"><Search size={11}/>attention transformers lecture</span><span className="mk-yt-dots"><Ellipsis size={13}/></span><span className="mk-yt-me">M</span></div>
      <div className="mk-video" onMouseLeave={() => setMenu(false)}>
        <div className="mk-slide">
          <span className="mk-slide-tag">Lecture 04 · Transformers</span>
          <b className="mk-slide-h">Attention is all you need</b>
          <small>Applied Cognitive Research</small>
          <span className="mk-slide-flow" aria-hidden="true"><i>Tokens</i><u/><i>Self-attention</i><u/><i>Context</i></span>
        </div>
        <button type="button" className="mk-launcher" aria-label="Show Noetix actions" onClick={() => setMenu(true)} onMouseEnter={() => setMenu(true)}><img src={appIcon} alt=""/></button>
        {menu && <div className="mk-vmenu"><div className="mk-vmenu-head"><img src={appIcon} alt=""/><b>NOETIX</b><button type="button" aria-label="Collapse" onClick={() => setMenu(false)}>›</button></div>
          {[{ id: 'summary', l: 'Summary', i: <Sparkles size={15}/> }, { id: 'transcript', l: 'Transcript', i: <FileText size={15}/> }, { id: 'highlights', l: 'Highlight', i: <Highlighter size={15}/> }, { id: 'chat', l: 'Chat', i: <MessageCircle size={15}/> }, { id: 'note', l: 'Create note', i: <Pencil size={15}/> }].map((a) => <button key={a.id} type="button" onClick={() => act(a.id)}>{a.i}{a.l}</button>)}</div>}
        {noteOpen && <div className="mk-noteflow"><div className="mk-row between"><b>Create note <small>· {fmt(time)}</small></b><button type="button" className="mk-x" onClick={() => setNoteOpen(false)} aria-label="Close"><X size={13}/></button></div>
          <div className="mk-modes"><button type="button" aria-pressed={noteMode === 'ai'} onClick={() => setNoteMode('ai')}>Draft with AI</button><button type="button" aria-pressed={noteMode === 'manual'} onClick={() => setNoteMode('manual')}>Write manually</button></div>
          <label>{noteMode === 'ai' ? 'Optional AI instruction' : 'Your note'}<span className="mk-textarea">{noteMode === 'ai' ? 'What should the note focus on?' : 'Write a note about this moment…'}</span></label>
          <button type="button" className="mk-primary" onClick={addNote}>{noteMode === 'ai' ? 'Draft with AI and open notes' : 'Open notes with my note'}</button><p className="mk-faint c">Saved with the video timestamp</p></div>}
        <div className="mk-vbar">
          <div className="mk-vprog"><span style={{ width: `${(time / DURATION) * 100}%` }}/><em style={{ left: `${(time / DURATION) * 100}%` }}/></div>
          <div className="mk-vctl">
            <Play size={15} fill="currentColor"/><SkipForward size={14} fill="currentColor"/>
            <span className="mk-vvol"><Volume2 size={15}/><i/></span>
            <span className="mk-vtime">{fmt(time)} / {fmt(DURATION)}</span>
            <span className="mk-vctl-right"><Captions size={15}/><Settings size={14}/><PictureInPicture2 size={13}/><RectangleHorizontal size={14}/><Maximize size={13}/></span>
          </div>
        </div>
      </div>
      <div className="mk-vtitle">
        <h4>The Architecture of Modern LLMs: Attention, Transformers and Latent Reasoning</h4>
        <div className="mk-vmeta">
          <span className="mk-yt-channel"><i aria-hidden="true">A</i><span><b>Applied Cognitive Research</b><small>184K subscribers</small></span></span>
          <span className="mk-yt-sub">Subscribe</span>
          <span className="mk-yt-acts"><i><ThumbsUp size={12}/>4.1K<u/><ThumbsDown size={12}/></i><i><Share2 size={12}/>Share</i><i><ListPlus size={12}/>Save</i></span>
        </div>
        <p className="mk-yt-views">142K views · 3 weeks ago · #transformers #attention #llm</p>
      </div>
      <div className="mk-hint"><span className="mk-pulse"/> {t('Hover the Noetix button on the video, then try Create note')}</div>
    </div>

    <Panel tab={tab} onTab={setTab} tabs={[{ id: 'summary', label: 'Summary' }, { id: 'transcript', label: 'Transcript' }, { id: 'highlights', label: 'Highlights' }, { id: 'notes', label: 'Notes' }, { id: 'chat', label: 'Chat' }]}>
      {tab === 'summary' && <SummaryBlock badge="Video brief" minutes={4}
        overview={t('The talk explains how attention lets a model weigh every token against every other token, how transformer blocks stack, and why inference tricks like a KV cache matter.')}
        takeaways={[t('Attention builds context – each token is compared with all others.'), t('Blocks add memory – feed-forward layers act like associative memory.'), t('Caching speeds inference – a KV cache avoids recomputing history.'), t('Trade-offs are real – latency, memory and quality pull against each other.')]}/>}
      {tab === 'transcript' && <div className="mk-stack">
        <div className="mk-search"><Search size={14}/><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search transcript" aria-label="Search transcript"/></div>
        <div className="mk-row between"><span className="mk-select">All chapters ⌄</span><span className="mk-faint">{shown.length} of {SEGMENTS.length} sections</span></div>
        {shown.length === 0 && <Empty icon={<Search size={20}/>} text="No section matches your search."/>}
        {shown.map((s) => <button type="button" key={s.t} className={`mk-seg${time >= s.t && time < s.t + 400 ? ' now' : ''}`} onClick={() => jump(s.t)}><span className="mk-time"><Play size={9} fill="currentColor"/> {s.label}</span><p>{t(s.text)}</p></button>)}</div>}
      {tab === 'highlights' && <div className="mk-stack"><h4 className="mk-mark">Highlights {marked.length}</h4>
        {SEGMENTS.map((s) => marked.includes(s.t)
          ? <div key={s.t} className="mk-note mk-hl"><button type="button" className="mk-time" onClick={() => jump(s.t)}><Play size={9} fill="currentColor"/> {s.label}</button><p>{t(s.text)}</p></div>
          : null)}
        {SEGMENTS.filter((s) => !marked.includes(s.t)).slice(0, 2).map((s) => <button type="button" key={s.t} className="mk-seg" onClick={() => setMarked((all) => [...all, s.t])}><span className="mk-faint"><Highlighter size={11}/> Add highlight</span><p>{t(s.text)}</p></button>)}</div>}
      {tab === 'notes' && <div className="mk-stack"><h4 className="mk-mark">Notes {notes.length}</h4>
        {notes.map((n) => <div key={n.id} className="mk-note"><div className="mk-row between"><button type="button" className="mk-time" onClick={() => n.time && jump(Number(n.time.split(':')[0]) * 60 + Number(n.time.split(':')[1]))}><Play size={9} fill="currentColor"/> {n.time}</button><span className="mk-saved-tag"><Check size={11}/> Saved</span></div><p>{n.text}</p><div className="mk-row between"><button className="mk-ghost" type="button"><Pencil size={12}/> Edit</button><Trash2 size={13} className="mk-faint"/></div></div>)}</div>}
      {tab === 'chat' && <div className="mk-stack"><span className="mk-eyebrow">QUESTIONS FROM THIS VIDEO</span>
        {answers.length === 0 && QUESTIONS.map((q, i) => <button key={q.q} type="button" className="mk-prompt" onClick={() => setAnswers((a) => [...a, i])}><span className="mk-prompt-i"><Sparkles size={14}/></span><span><b>{t(q.q)}</b><small>Based on this video</small></span><ArrowUpRight size={14}/></button>)}
        {answers.map((i) => <div key={i} className="mk-thread"><Bubble who="you">{t(QUESTIONS[i].q)}</Bubble><Bubble who="ai">{t(QUESTIONS[i].a)} {QUESTIONS[i].cites.map((c) => <Cite key={c} time={c} onClick={() => jump(Number(c.split(':')[0]) * 60 + Number(c.split(':')[1]))}/>)}</Bubble></div>)}
        <div className="mk-input"><span>Ask a question about the video…</span><Send size={14}/></div></div>}
    </Panel>
  </div>;
}

/* ------------------------------------------------------------------ */
/* 3. Export demo                                                      */
/* ------------------------------------------------------------------ */

type Dest = 'notion' | 'obsidian' | 'pdf' | 'word' | 'markdown' | 'text';
type What = 'summary' | 'transcript' | 'notes' | 'all';
const DESTS: { id: Dest; label: string; hint: string; paid?: string }[] = [
  { id: 'notion', label: 'Notion', hint: 'Pages in your workspace', paid: 'Pro' },
  { id: 'obsidian', label: 'Obsidian', hint: 'Notes in your vault', paid: 'Starter' },
  { id: 'pdf', label: 'PDF', hint: 'A ready-to-share file' },
  { id: 'word', label: 'Word', hint: '.docx documents' },
  { id: 'markdown', label: 'Markdown', hint: '.md files' },
  { id: 'text', label: 'Text', hint: '.txt files' },
];
const WHATS: { id: What; label: string }[] = [{ id: 'summary', label: 'Summary' }, { id: 'transcript', label: 'Transcript' }, { id: 'notes', label: 'Notes' }, { id: 'all', label: 'Everything' }];

export function NotionLogo({ size = 16 }: { size?: number }) {
  return <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true"><path fill="#111" d="M4.459 4.208c.746.606 1.026.56 2.428.466l13.215-.793c.28 0 .047-.28-.046-.326L17.86 1.968c-.42-.326-.981-.7-2.055-.607L3.01 2.295c-.466.046-.56.28-.374.466zm.793 3.08v13.904c0 .747.373 1.027 1.214.98l14.523-.84c.841-.046.935-.56.935-1.167V6.354c0-.606-.233-.933-.748-.887l-15.177.887c-.56.047-.747.327-.747.933zm14.337.745c.093.42 0 .84-.42.888l-.7.14v10.264c-.608.327-1.168.514-1.635.514-.748 0-.935-.234-1.495-.933l-4.577-7.186v6.952L12.21 19s0 .84-1.168.84l-3.222.186c-.093-.186 0-.653.327-.746l.84-.233V9.854L7.822 9.76c-.094-.42.14-1.026.793-1.073l3.456-.233 4.764 7.279v-6.44l-1.215-.139c-.093-.514.28-.887.747-.933zM1.936 1.035l13.31-.98c1.634-.14 2.055-.047 3.082.7l4.249 2.986c.7.513.934.653.934 1.213v16.378c0 1.026-.373 1.634-1.68 1.726l-15.458.934c-.98.047-1.448-.093-1.962-.747l-3.129-4.06c-.56-.747-.793-1.306-.793-1.96V2.667c0-.839.374-1.54 1.447-1.632z"/></svg>;
}

function DestMark({ id }: { id: Dest }) {
  if (id === 'obsidian') return <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M15.6 2.4 7.2 6 4.5 13.2l4 8.1 7.6-1.2 3.6-6.3-2.4-7.2-1.7-2.2Z" fill="#7c3aed"/><path d="m15.6 2.4-3 7.8 4.9 3.7 2.3-4.6-1.7-4.7-2.5-2.2ZM8.5 21.3l1-7.5 7.6-1-1 7.5-7.6 1Z" fill="#a78bfa" opacity=".85"/></svg>;
  if (id === 'notion') return <b className="mk-mk notion"><NotionLogo size={18}/></b>;
  if (id === 'pdf') return <b className="mk-mk pdf">PDF</b>;
  if (id === 'word') return <b className="mk-mk word">W</b>;
  return <b className="mk-mk plain">{id === 'markdown' ? 'M↓' : 'Aa'}</b>;
}

export function ExportDemo() {
  const [dest, setDest] = useState<Dest>('obsidian');
  const [what, setWhat] = useState<What>('all');
  // The video's own title: the made-up YouTube page stays in English in every language.
  const name = 'The Architecture of Modern LLMs';
  const sections = what === 'all' ? ['Summary', 'Transcript', 'Notes'] : [WHATS.find((w) => w.id === what)!.label];
  const ext = dest === 'text' ? 'txt' : dest === 'pdf' ? 'pdf' : dest === 'word' ? 'docx' : 'md';
  const body = (s: string) => s === 'Summary' ? t('The talk explains how attention lets a model weigh every token…') : s === 'Transcript' ? `[02:15] ${t('Self-attention compares every token with every other token…')}` : `[02:15] ${t('Main idea: self-attention builds context…')}`;

  return <div className="mk-export" dir="ltr">
    <div className="mk-dialog">
      <div className="mk-dialog-head"><div><small>YOUTUBE</small><h4>Export</h4></div><X size={15}/></div>
      <span className="mk-label">Destination</span>
      <div className="mk-dest">{DESTS.map((d) => <button key={d.id} type="button" className={dest === d.id ? 'on' : ''} onClick={() => setDest(d.id)}><span className={`mk-dest-i ${d.id}`}>{d.id === 'notion' ? <NotionLogo size={18}/> : d.id === 'obsidian' ? '◈' : d.id === 'markdown' ? 'M↓' : d.id === 'pdf' ? 'PDF' : d.id === 'word' ? 'W' : 'Aa'}</span><span><b>{d.label}</b><small>{d.hint}</small></span></button>)}</div>
      <span className="mk-label">What to export</span>
      <div className="mk-chips">{WHATS.map((w) => <button key={w.id} type="button" className={what === w.id ? 'on' : ''} onClick={() => setWhat(w.id)}>{w.label}</button>)}</div>
      <span className="mk-label">Video name</span>
      <div className="mk-field">{name}</div>
      <div className="mk-path">Noetix › YouTube › {name}</div>
      <p className="mk-faint">Exporting again with the same name replaces the previous export.</p>
      <div className="mk-dialog-foot"><span className="mk-btn-ghost">Cancel</span><span className="mk-primary">Export to {DESTS.find((d) => d.id === dest)!.label}</span></div>
    </div>

    <div className="mk-result" aria-live="polite">
      <span className="mk-eyebrow">{t('WHAT YOU GET')}</span>
      <div className="mk-flow" aria-hidden="true">
        <span className="mk-flow-src"><img src={appIcon} alt=""/>Noetix</span><i/>
        {DESTS.map((d) => <span key={d.id} className={`mk-flow-dst ${d.id}${dest === d.id ? ' on' : ''}`}><DestMark id={d.id}/></span>)}
      </div>
      {dest === 'obsidian' && <div className="mk-notion"><h5>{name}</h5><div className="mk-npage"><DestMark id="obsidian"/> {name.toLowerCase().replace(/ /g, '-')}.md</div>{sections.map((s) => <div key={s} className="mk-npage"><FileText size={14}/> {s}</div>)}<p className="mk-faint">Obsidian receives one combined note with every section.</p></div>}
      {dest === 'notion' && <div className="mk-notion"><h5>{name}</h5>{sections.map((s) => <div key={s} className="mk-npage"><FileText size={14}/> {s}</div>)}<p className="mk-faint">One Notion page per video, with a sub-page for each section you picked.</p></div>}
      {dest === 'pdf' && <div className="mk-paper" key="pdf"><div className="mk-paper-bar"><DestMark id="pdf"/><span>{name.toLowerCase().replace(/ /g, '-')}.pdf</span></div>
        <div className="mk-page"><small>YOUTUBE · noetixhub.com</small><h5>{name}</h5>{sections.map((x) => <div key={x}><h6>{x}</h6><p>{body(x)}</p></div>)}</div></div>}
      {dest === 'word' && <div className="mk-paper word" key="word"><div className="mk-paper-bar"><DestMark id="word"/><span>{name.toLowerCase().replace(/ /g, '-')}.docx</span><em>Heading 1 · Calibri</em></div>
        <div className="mk-page"><h5>{name}</h5>{sections.map((x) => <div key={x}><h6>{x}</h6><p>{body(x)}</p></div>)}</div></div>}
      {(dest === 'markdown' || dest === 'text') && <div className="mk-file"><div className="mk-file-name"><FileText size={13}/> {name.toLowerCase().replace(/ /g, '-')}.{ext}</div>
        <pre>{dest === 'markdown' ? `# ${name}\n\n${sections.map((s) => `## ${s}\n${s === 'Summary' ? t('The talk explains how attention…') : s === 'Transcript' ? `[02:15] ${t('Self-attention compares…')}` : `[02:15] ${t('Main idea: …')}`}`).join('\n\n')}` : `${name.toUpperCase()}\n\n${sections.map((s) => `${s}\n${s === 'Summary' ? t('The talk explains how attention…') : s === 'Transcript' ? `[02:15] ${t('Self-attention compares…')}` : `[02:15] ${t('Main idea: …')}`}`).join('\n\n')}`}</pre></div>}
      <p className="mk-where">Lands in <b>Noetix › YouTube › …</b>{dest === 'markdown' || dest === 'text' ? ' as a download' : ''}</p>
    </div>
  </div>;
}

/* ------------------------------------------------------------------ */
/* 4. Models and allowances (names from the real billing catalog)      */
/* ------------------------------------------------------------------ */

type Provider = 'anthropic' | 'openai' | 'qwen' | 'google';
const PROVIDER_MARK: Record<Provider, string> = { anthropic: 'A', openai: '◎', qwen: 'Q', google: 'G' };
const MODELS: { id: string; name: string; desc: string; provider?: Provider; plan?: string; tier?: string }[] = [
  { id: 'auto', name: 'Auto', desc: 'Noetix picks the best model for each task.' },
  { id: 'haiku', name: 'Claude Haiku 5.5', desc: 'Fast, accurate and well-structured writing.', provider: 'anthropic' },
  { id: 'sonnet', name: 'Claude Sonnet 5.5', desc: 'High-quality summaries and analysis.', provider: 'anthropic', tier: 'Advanced' },
  { id: 'gemini', name: 'Gemini 4 Carbon', desc: 'Google’s most capable everyday model.', provider: 'google', tier: 'Advanced' },
  { id: 'qwenmax', name: 'Qwen 4 Max', desc: 'Qwen’s flagship model.', provider: 'qwen', tier: 'Advanced' },
  { id: 'opus', name: 'Claude Opus 5.5', desc: 'Top-tier depth for demanding material.', provider: 'anthropic', tier: 'Deep' },
  { id: 'astra', name: 'GPT-6.2 Astra', desc: 'OpenAI’s most capable model.', provider: 'openai', plan: 'Ultimate', tier: 'Deep' },
];

export function ModelDemo() {
  const [open, setOpen] = useState(true);
  const [pick, setPick] = useState('sonnet');
  const [nudge, setNudge] = useState('');
  const active = MODELS.find((m) => m.id === pick)!;
  return <div className="mk-model" dir="ltr">
    {open && <div className="mk-pop"><div className="mk-pop-head"><b>AI model</b><span className="mk-pill pro">Pro plan</span></div>
      <div className="mk-pop-list">{MODELS.map((m) => <button key={m.id} type="button" className={`mk-opt${pick === m.id ? ' on' : ''}${m.plan ? ' locked' : ''}`}
        onClick={() => { if (m.plan) { setNudge(`${m.name} is included in the ${m.plan} plan.`); return; } setNudge(''); setPick(m.id); }}>
        <span className={`mk-prov ${m.provider ?? 'auto'}`}>{m.provider ? PROVIDER_MARK[m.provider] : <Sparkles size={12}/>}</span>
        <span className="mk-opt-text"><b>{m.name}{m.tier && <em className="mk-prem">{m.tier}</em>}</b><small>{m.desc}</small></span>
        {m.plan ? <span className="mk-lock"><Lock size={11}/> {m.plan}</span> : pick === m.id && <Check size={14}/>}</button>)}</div>
      {nudge && <p className="mk-nudge">{nudge} <a href={localePath('/pricing')}>See plans</a></p>}
      <div className="mk-meter"><div className="mk-row between"><b>210 of 300 premium credits left</b><span className="mk-faint">Resets Dec 1</span></div><div className="mk-meter-bar"><span style={{ width: '70%' }}/></div>
        <p className="mk-faint">Claude Sonnet 5.5: 5 credits per use · Summaries: 612 of 1,000</p><a href={localePath('/pricing')}>Upgrade for more of everything ↗</a></div></div>}
    <ModelChip name={active.id === 'auto' ? 'Claude Haiku 5.5' : active.name} auto={active.id === 'auto'} left="210 credits left" open={open} onClick={() => setOpen((o) => !o)}/>
  </div>;
}
