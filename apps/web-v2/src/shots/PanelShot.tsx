// One live study panel with demo data. Quiz and cards are clicked into a telling state.
import { useEffect, useState } from 'react';
import { StudyPanel, type PanelTab } from '../components/StudyPanel';
import type { ItemDetail } from '../lib/api';
import { SUMMARY_AR, SUMMARY_EN, VIDEO_TITLE } from './data';

const ITEM = {
  id: 'demo', source_type: 'youtube', source_id: 'demo', url: 'https://www.youtube.com/watch?v=demo', title: VIDEO_TITLE,
  summary: null, notes: [], highlights: [], conversations: [], page_count: 0,
} as unknown as ItemDetail;

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const click = (selector: string, index = 0) => {
  const el = document.querySelectorAll<HTMLElement>(selector)[index];
  el?.click();
  return Boolean(el);
};

/** Clicks through the real UI to the moment worth showing. */
async function stage(kind: string) {
  await wait(600);
  if (kind === 'quiz') {
    click('.study-row-main');
    await wait(300);
    // Two right answers, then the third question answered and explained.
    for (const answer of [1, 2]) {
      click('.quiz-option', answer);
      await wait(200);
      click('.quiz-take .btn.primary');
      await wait(250);
    }
    click('.quiz-option', 0);
  }
  if (kind === 'cards') {
    click('.study-row-main');
    await wait(700);
    for (const rating of ['good', 'easy', 'good']) {
      click('.fc-flip');
      await wait(450);
      click(`.fc-rate.${rating}`);
      await wait(900);
    }
  }
  await wait(900);
  document.body.dataset.ready = '1';
}

export function PanelShot({ kind }: { kind: string }) {
  const tab: PanelTab = kind === 'quiz' ? 'quiz' : kind === 'cards' ? 'cards' : 'summary';
  const [current, setCurrent] = useState<PanelTab>(tab);
  const ar = new URLSearchParams(location.search).get('lang') === 'ar';
  useEffect(() => { void stage(kind); }, [kind]);
  return (
    <div className="shot-panel">
      <StudyPanel
        item={ITEM} tab={current} onTab={setCurrent}
        summary={{ text: ar ? SUMMARY_AR : SUMMARY_EN, busy: false, stage: '', error: null }}
        summaryEmpty={null} onSeek={() => undefined}
        notes={[]} onNotes={() => undefined} highlights={[]} onHighlights={() => undefined}
        sourceWord="video"
      />
    </div>
  );
}
