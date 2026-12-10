import { t } from '../i18n';

/**
 * Plan names, limits and features come from the server in English. Its fixed wording is in the
 * dictionaries; limits such as "800 / month" are rebuilt so the number stays and the words change.
 */
export function planText(text: string | null | undefined): string {
  if (!text) return '';
  const limit = /^([\d,]+)( \/ day| per 7 days| \/ month)$/.exec(text);
  if (limit) {
    const n = limit[1]!;
    if (limit[2] === ' / day') return t('{n} / day', { n });
    if (limit[2] === ' per 7 days') return t('{n} per 7 days', { n });
    return t('{n} / month', { n });
  }
  return t(text);
}

// The server's fixed plan wording, listed so the key script picks it up for the dictionaries.
export const SERVER_PLAN_TEXT = [
  t('Not included'), t('Page, video & PDF summaries'), t('Premium credits (Advanced & Deep models)'),
  t('AI chat messages'), t('AI note drafts'), t('AI slide decks'), t('Scanned PDF pages'), t('YouTube transcripts'),
  t('Saved highlights'), t('Saved notes (manual)'), t('Exports to Notion / Obsidian'), t('Cloud PDF storage & sync'),
  t('Web Library & PDF Reader'), t('Long PDFs (up to 2,000 pages) & deep Q&A'), t('Markdown & TXT export'), t('Priority support'),
  t('AI quizzes'), t('AI flashcard sets'),
  t('Best value'), t('Most popular'), t('Free'), t('Pro trial'),
  t('Try Noetix on your everyday reading and videos.'), t('For regular learners who want real room to work.'),
  t('For power users: the advanced models and room to use them.'),
  t('The highest everyday limits and the largest share of the top models.'),
  t('Every new account gets Pro for 7 days, with no card.'),
];

/** What the server says when a quiz or flashcard set cannot be made, listed so it is translated. */
export const SERVER_STUDY_TEXT = [
  t('Open this in your library before making a quiz.'), t('Open this in your library before making flashcards.'),
  t("Load this video's transcript before making a quiz."), t("Load this video's transcript before making flashcards."),
  t('Reopen the PDF before making a quiz.'), t('Reopen the PDF before making flashcards.'),
  t('This video has too little text to make a quiz from.'), t('This document has too little text to make a quiz from.'),
  t('This video has too little text to make flashcards from.'), t('This document has too little text to make flashcards from.'),
  t('This already has 10 quizzes. Delete one to make another.'), t('This already has 10 flashcard sets. Delete one to make another.'),
  t("Couldn't write a good quiz from this this time. You weren't charged; please try again."),
  t("Couldn't write good flashcards from this this time. You weren't charged; please try again."),
  t('The quiz assistant is temporarily unavailable.'), t('The flashcards assistant is temporarily unavailable.'),
  t('This is too long to turn into a quiz in one go.'), t('This is too long to turn into flashcards in one go.'),
];
