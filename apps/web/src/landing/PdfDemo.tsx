/* The PDF demo: Noetix Reader beside the side panel. Select-and-highlight on the page, and
   page references in the panel that turn the reader to that page. The document is made up. */
import { useState } from 'react';
import { ChevronLeft, ChevronRight, FileText, MessageCircle, Send, Sparkles, Trash2 } from 'lucide-react';
import { Panel, type Color } from './mockups';
import { t } from '../i18n';

const COLORS: Color[] = ['blue', 'yellow', 'green', 'pink', 'purple', 'orange', 'red'];

export const PAGES = [
  {
    title: 'Field notes on spaced practice',
    before: 'Most study plans pack a topic into one long session. It feels productive, and the feeling fades within days.',
    key: 'Returning to the same material after a gap makes it noticeably easier to recall later.',
    after: 'The pages that follow look at how long that gap should be, and what to do during it.',
  },
  {
    title: '2. Choosing the gap',
    before: 'A gap that is too short turns review into repetition: the answer is still sitting in front of you.',
    key: 'A useful gap is long enough that remembering takes some effort, but not so long that nothing comes back.',
    after: 'In practice, start with a day, then widen the interval each time recall succeeds.',
  },
  {
    title: '3. What to do in a review',
    before: 'Rereading is comfortable, because familiar text is easy to mistake for knowledge.',
    key: 'Close the document and answer from memory first, then check what you missed.',
    after: 'The misses are the list for next time. Everything else can wait longer.',
  },
];

export function PdfDemo() {
  const [tab, setTab] = useState('summary');
  const [page, setPage] = useState(0);
  const [color, setColor] = useState<Color>('yellow');
  const [marks, setMarks] = useState<Partial<Record<number, Color>>>({});
  const [asked, setAsked] = useState(false);

  const current = PAGES[page]!;
  const mark = (next: Color) => {
    setColor(next);
    setMarks((rows) => ({ ...rows, [page]: next }));
    setTab('highlights');
  };
  const unmark = (index: number) => setMarks((rows) => {
    const next = { ...rows };
    delete next[index];
    return next;
  });
  const ref = (index: number) => (
    <button type="button" className="mk-pageref" onClick={() => setPage(index)} aria-label={`Go to page ${index + 1}`}>
      p. {index + 1}
    </button>
  );
  const marked = PAGES.map((_, index) => index).filter((index) => marks[index]);

  return <div className="mk-demo" dir="ltr">
    <div className="mk-browser">
      <div className="mk-reader-bar">
        <FileText size={13} aria-hidden="true"/><b>spaced-practice.pdf</b>
        <span className="mk-reader-pages">
          <button type="button" aria-label="Previous page" disabled={page === 0} onClick={() => setPage(page - 1)}><ChevronLeft size={13}/></button>
          <span aria-live="polite">{page + 1} / {PAGES.length}</span>
          <button type="button" aria-label="Next page" disabled={page === PAGES.length - 1} onClick={() => setPage(page + 1)}><ChevronRight size={13}/></button>
        </span>
      </div>
      <div className="mk-reader-desk">
        <article className="mk-sheet">
          <h4>{t(current.title)}</h4>
          <p>{t(current.before)}</p>
          <div className="mk-sel-wrap">
            <div className="mk-toolbar" role="toolbar" aria-label="Selection toolbar (demo)">
              <button type="button" className="mk-tb-main" onClick={() => mark(color)}><Sparkles size={12}/> Highlight</button>
              <span className="mk-dots">{COLORS.map((c) => <button key={c} type="button" aria-label={`Highlight ${c}`} className={`mk-dot ${c}${color === c ? ' on' : ''}`} onClick={() => mark(c)}/>)}</span>
              <button type="button" onClick={() => { setAsked(true); setTab('chat'); }}><MessageCircle size={12}/> Ask</button>
            </div>
            <p><span className={marks[page] ? `mk-hl ${marks[page]}` : 'mk-selected'}>{t(current.key)}</span></p>
          </div>
          <p>{t(current.after)}</p>
          <footer>{page + 1}</footer>
        </article>
      </div>
      <div className="mk-hint"><span className="mk-pulse"/> {t('Try it: highlight the line, then press a page number in the panel')}</div>
    </div>

    <Panel height={430} tab={tab} onTab={setTab} tabs={[{ id: 'summary', label: 'Summary' }, { id: 'highlights', label: 'Highlights' }, { id: 'notes', label: 'Notes' }, { id: 'chat', label: 'Chat' }]}>
      {tab === 'summary' && <div className="mk-brief">
        <div className="mk-brief-bar"><span className="mk-kicker">PDF brief</span><small>3 pages</small></div>
        <h4 className="mk-mark">Overview</h4>
        <p className="mk-lead">{t('Short, spaced reviews beat one long session, as long as each review makes you work to remember.')}</p>
        <h4 className="mk-mark tone-1">Key takeaways</h4>
        <div className="mk-slip"><i/><p><b>{t('Space it out.')}</b> {t('A return after a gap sticks better.')} {ref(0)}</p></div>
        <div className="mk-slip"><i/><p><b>{t('Make recall effortful.')}</b> {t('Widen the gap after each success.')} {ref(1)}</p></div>
        <div className="mk-slip"><i/><p><b>{t('Test, then check.')}</b> {t('Answer from memory before rereading.')} {ref(2)}</p></div>
      </div>}
      {tab === 'highlights' && <div className="mk-stack">
        <h4 className="mk-mark">Highlights {marked.length}</h4>
        {marked.length === 0 && <div className="mk-empty"><p>Select a line on the page and pick a color.</p></div>}
        {marked.map((index) => <div key={index} className={`mk-saved ${marks[index]}`}>
          <p><mark>{t(PAGES[index]!.key)}</mark> {ref(index)}</p>
          <button type="button" aria-label="Remove highlight" onClick={() => unmark(index)}><Trash2 size={13}/></button>
        </div>)}
      </div>}
      {tab === 'notes' && <div className="mk-stack">
        <h4 className="mk-mark">Saved notes 1</h4>
        <div className="mk-note"><p><b>{t('Try this:')}</b> {t('review tomorrow from memory, then wait three days.')} {ref(1)}</p><span className="mk-saved-tag">AI note</span></div>
      </div>}
      {tab === 'chat' && <div className="mk-stack">
        <div className="mk-thread">
          {asked ? <>
            <div className="mk-bubble you">{t('How long should I wait before reviewing?')}</div>
            <div className="mk-bubble ai"><span className="mk-bubble-who">Noetix</span><span>{t('Wait until remembering takes some effort. The document suggests starting with a day and widening the gap each time you succeed.')}</span> {ref(1)}</div>
          </> : <button type="button" className="mk-prompt" onClick={() => setAsked(true)}><span className="mk-prompt-i"><Sparkles size={14}/></span><span><b>{t('How long should I wait before reviewing?')}</b><small>Based on this PDF</small></span></button>}
        </div>
        <div className="mk-input"><span>Ask a question about this PDF…</span><Send size={14}/></div>
      </div>}
    </Panel>
  </div>;
}
