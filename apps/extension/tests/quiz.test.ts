import { describe, expect, it } from 'vitest';
import { quizPercentage, scoreQuizAnswers } from '../features/quizzes/utils/quiz.utils';
import { readQuiz } from '../shared/api/api';

describe('quizzes', () => {
  it('scores answers and collects missed questions', () => {
    const questions = [
      { id: 'q1', type: 'mcq' as const, question: 'A?', options: ['1', '2'], answer: 0, explanation: 'e1', src: null },
      { id: 'q2', type: 'true_false' as const, question: 'B?', options: ['True', 'False'], answer: 1, explanation: 'e2', src: { t: 42 } },
      { id: 'q3', type: 'mcq' as const, question: 'C?', options: ['x', 'y'], answer: 1, explanation: '', src: { p: 3 } },
    ];
    const res = scoreQuizAnswers(questions, [0, 0, null]);
    expect(res.score).toBe(1);
    expect(res.total).toBe(3);
    expect(res.missed.map((q) => q.id)).toEqual(['q2', 'q3']);
    expect(quizPercentage(res.score, res.total)).toBe(33);
    expect(quizPercentage(0, 0)).toBe(0);
  });

  it('normalizes raw backend quiz payloads', () => {
    const quiz = readQuiz({
      id: 'qz-1',
      content_id: 'cnt-1',
      title: 'Intro Quiz',
      dir: 'rtl',
      difficulty: 'hard',
      question_count: 1,
      questions: [
        {
          id: 'q1',
          type: 'mcq',
          question: 'What?',
          options: ['A', 'B'],
          answer: 1,
          explanation: 'Because B.',
          src: { p: 5 },
        },
      ],
      attempts: [{ id: 'a1', score: 1, total: 1, answers: [{ question_id: 'q1', choice: 1, correct: true }], created_at: '2026-01-01' }],
      best_score: 1,
      source_title: 'Lecture',
      updated_at: '2026-01-01',
    });
    expect(quiz.dir).toBe('rtl');
    expect(quiz.difficulty).toBe('hard');
    expect(quiz.bestScore).toBe(1);
    expect(quiz.lastScore).toBe(1);
    expect(quiz.questions[0]?.src).toEqual({ p: 5 });
  });
});
