import type { QuizQuestion } from '../../../shared/api/api';

export function quizPercentage(score: number, total: number): number {
  if (!total || total <= 0) return 0;
  return Math.round((score / total) * 100);
}

export function scoreQuizAnswers(
  questions: readonly QuizQuestion[],
  choices: readonly (number | null)[],
): { score: number; total: number; missed: QuizQuestion[] } {
  let score = 0;
  const missed: QuizQuestion[] = [];
  for (let i = 0; i < questions.length; i += 1) {
    const q = questions[i]!;
    if (choices[i] === q.answer) score += 1;
    else missed.push(q);
  }
  return { score, total: questions.length, missed };
}
