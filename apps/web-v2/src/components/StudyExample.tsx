/** What a flashcard set and a quiz are like, to try before making one. Nothing here is saved. */
import { useEffect, useState } from 'react';
import { getLocale, t } from '../i18n';
import type { Quiz, QuizQuestion, Rating } from '../lib/api';
import { RATINGS, comesBack } from './FlashcardsTab';
import { QuizResult, TakeQuiz } from './QuizTab';

interface Words {
  title: string;
  cards: { front: string; back: string }[];
  questions: { type: QuizQuestion['type']; question: string; options: string[]; answer: number; explanation: string }[];
}

// The same subject as the example lesson on the whiteboard page (board/sample).
const EN: Words = {
  title: 'Why is the sky blue?',
  cards: [
    { front: 'Why does the sky look blue?', back: 'Air scatters short blue waves far more than long red ones, so blue reaches your eyes from every direction.' },
    { front: 'Why is a sunset red?', back: 'The light crosses much more air. Most of the blue is scattered away, and red and orange are left.' },
    { front: 'What is this scattering called?', back: 'Rayleigh scattering. It grows as the wavelength gets shorter.' },
  ],
  questions: [
    { type: 'mcq', question: 'Which colour does air scatter more?', options: ['Red', 'Orange', 'Blue', 'Yellow'], answer: 2, explanation: 'Blue has the shortest wave of these four, and short waves scatter the most.' },
    { type: 'true_false', question: 'At sunset, sunlight crosses less air than at noon.', options: ['True', 'False'], answer: 1, explanation: 'It crosses much more air. That is why its blue is gone before it reaches you.' },
  ],
};
const AR: Words = {
  title: 'ليه السما زرقا؟',
  cards: [
    { front: 'ليه السما لونها أزرق؟', back: 'الهوا بيبعتر الموجات القصيرة الزرقا أكتر بكتير من الطويلة الحمرا، فالأزرق بيوصل لعينك من كل ناحية.' },
    { front: 'ليه الغروب لونه أحمر؟', back: 'النور بيعدي في هوا أكتر بكتير. معظم الأزرق بيتبعتر في السكة، ويفضل الأحمر والبرتقالي.' },
    { front: 'التبعتر ده اسمه إيه؟', back: 'تشتت رايلي (Rayleigh scattering). وبيزيد كل ما الموجة تبقى أقصر.' },
  ],
  questions: [
    { type: 'mcq', question: 'أنهي لون الهوا بيبعتره أكتر؟', options: ['الأحمر', 'البرتقالي', 'الأزرق', 'الأصفر'], answer: 2, explanation: 'موجة الأزرق أقصر واحدة في الأربعة، والموجات القصيرة هي اللي بتتبعتر أكتر.' },
    { type: 'true_false', question: 'وقت الغروب، نور الشمس بيعدي في هوا أقل من وقت الضهر.', options: ['صح', 'غلط'], answer: 1, explanation: 'بالعكس، بيعدي في هوا أكتر بكتير. وعشان كده الأزرق بيضيع قبل ما يوصلك.' },
  ],
};
const words = () => (getLocale() === 'ar' ? AR : EN);
const dirOf = () => (getLocale() === 'ar' ? 'rtl' : 'ltr');

/** When a new card comes back for each rating, as the server plans it (services/flashcards.py). */
const NEXT: Record<Rating, number> = { again: 60, hard: 360, good: 86_400, easy: 345_600 };

function Frame({ hint, children }: { hint: string; children: React.ReactNode }) {
  return (
    <section className="st-ex" aria-label={t('Example')}>
      <header><span className="ex-tag">{t('Example')}</span><small>{hint}</small></header>
      {children}
    </section>
  );
}

export function CardsExample() {
  const { cards } = words();
  const [at, setAt] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [leaving, setLeaving] = useState<Rating | null>(null);
  const [rated, setRated] = useState<Rating | null>(null);
  const [touched, setTouched] = useState(false);
  const rtl = dirOf() === 'rtl';

  // The first card turns over once by itself, to show that it has a back.
  useEffect(() => {
    if (touched || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const turn = window.setTimeout(() => setFlipped(true), 1600);
    return () => window.clearTimeout(turn);
  }, [touched]);

  const flip = () => { setTouched(true); setFlipped((f) => !f); };
  const rate = (rating: Rating) => {
    if (leaving) return;
    setTouched(true);
    setRated(rating);
    setLeaving(rating);
    window.setTimeout(() => {
      setFlipped(false);
      setLeaving(null);
      setAt((i) => (i + 1) % cards.length);
    }, 260);
  };
  const card = cards[at]!;

  return (
    <Frame hint={t('Tap the card, then say how well you knew it')}>
      <div className="fc-stack">
        <span className="fc-under one" aria-hidden="true" />
        <span className="fc-under two" aria-hidden="true" />
        <div key={at} className={`fc-mover enter-next${leaving ? ` out-${leaving}${rtl ? ' rtl' : ''}` : ''}`}>
          <button type="button" dir={dirOf()} className={`fc-flip${flipped ? ' flipped' : ''}`} onClick={flip} aria-label={flipped ? t('Show the question') : t('Show the answer')}>
            <span className="fc-face fc-face-front">
              <small>{t('Question')}</small>
              <span className="fc-num">{at + 1} / {cards.length}</span>
              <span className="fc-front">{card.front}</span>
              <em>{t('Tap to flip')}</em>
            </span>
            <span className="fc-face fc-face-back" aria-hidden={!flipped}>
              <small>{t('Answer')}</small>
              <span className="fc-num">{at + 1} / {cards.length}</span>
              <span className="fc-back">{card.back}</span>
            </span>
          </button>
        </div>
      </div>
      <div className="fc-rates" role="group" aria-label={t('How well did you know it?')}>
        {RATINGS.map((r) => (
          <button key={r.id} type="button" className={`fc-rate ${r.id}`} disabled={!flipped} onClick={() => rate(r.id)}>
            <b>{t(r.label)}</b><small>{comesBack(NEXT[r.id])}</small>
          </button>
        ))}
      </div>
      <p className="st-ex-note" role="status">
        {rated ? t('That card would come back in {time}.', { time: comesBack(NEXT[rated], 'long') }) : t('The time under each button is when the card comes back.')}
      </p>
    </Frame>
  );
}

function exampleQuiz(): Quiz {
  const { title, questions } = words();
  return {
    id: 'example', contentId: '', title, dir: dirOf(), difficulty: 'easy', questionCount: questions.length,
    questions: questions.map((q, i) => ({ ...q, id: `q${i}`, src: null })),
    attempts: [], attemptsCount: 0, bestScore: null, lastScore: null, sourceTitle: '', sourceType: 'youtube', sourceId: '', updatedAt: '',
  };
}

export function QuizExample() {
  const [quiz] = useState(exampleQuiz);
  const [index, setIndex] = useState(0);
  const [choices, setChoices] = useState<(number | null)[]>(() => quiz.questions.map(() => null));
  const restart = () => { setIndex(0); setChoices(quiz.questions.map(() => null)); };
  const answers = quiz.questions.map((q, i) => ({ questionId: q.id, choice: choices[i] ?? null, correct: choices[i] === q.answer }));
  const done = index >= quiz.questions.length;

  return (
    <Frame hint={done ? t('Your score, and what to review') : t('Go on, answer it')}>
      {done ? (
        <QuizResult quiz={quiz} onRetry={restart}
          attempt={{ id: '', score: answers.filter((a) => a.correct).length, total: answers.length, answers, createdAt: '' }} />
      ) : (
        <TakeQuiz quiz={quiz} index={index} choices={choices} error={null}
          onChoose={(choice) => setChoices((all) => all.map((c, i) => (i === index ? choice : c)))}
          onNext={() => setIndex((i) => i + 1)} />
      )}
    </Frame>
  );
}
