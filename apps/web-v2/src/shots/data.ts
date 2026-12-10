// Demo data for the store screenshots: one study topic (how neural networks learn) shown across
// every feature. Served to the real components through a fake API (see mock.ts).
import { normalizeDeck, type Deck } from '@noetix/slides';
import TRANSCRIPT_JSON from './gd-transcript.json';

export const VIDEO_TITLE = 'How Neural Networks Learn · Deep Learning, Lecture 3';

export const SUMMARY_EN = `## Overview
A neural network learns by adjusting thousands of small weights. This lecture follows one prediction from input to output, measures how wrong it was, and shows how every weight is nudged to do better next time.

## Layers and weights
- Each **neuron** adds up its inputs, each multiplied by a weight, then applies an activation. 0:42
- Stacking layers turns simple features into complex ones: edges, then shapes, then faces. 3:15

## Learning from mistakes
- A **loss function** scores how far the prediction is from the right answer. 6:08
- **Backpropagation** works out how much each weight caused the error. 9:30

## Key points
- Training is a loop: predict, measure the loss, adjust the weights, repeat.
- Gradient descent takes small steps downhill on the loss.
- More data helps, until the model starts to memorize instead of learn.
`;

export const SUMMARY_AR = `## نظرة عامة
تتعلّم الشبكة العصبية بضبط آلاف الأوزان الصغيرة. تتابع هذه المحاضرة تنبؤًا واحدًا من المدخل إلى المخرج، وتقيس مقدار الخطأ، ثم توضّح كيف يُعدَّل كل وزن ليصبح أفضل في المرة القادمة.

## الطبقات والأوزان
- كل **عصبون** يجمع مدخلاته بعد ضرب كل منها في وزن، ثم يطبّق دالة تنشيط. 0:42
- تكديس الطبقات يحوّل الملامح البسيطة إلى ملامح معقدة: حواف، ثم أشكال، ثم وجوه. 3:15

## التعلّم من الأخطاء
- **دالة الخسارة** تقيس بُعد التنبؤ عن الإجابة الصحيحة. 6:08
- **الانتشار العكسي** يحدد مساهمة كل وزن في الخطأ. 9:30

## أهم النقاط
- التدريب حلقة: تنبّأ، قِس الخسارة، عدّل الأوزان، كرّر.
- الانحدار التدريجي يأخذ خطوات صغيرة نحو أقل خسارة.
`;

const q = (id: string, question: string, options: string[], answer: number, explanation: string, t: number) =>
  ({ id, type: 'mcq', question, options, answer, explanation, src: { t } });

// Quiz, cards and slides follow the real video (3Blue1Brown, Deep Learning Chapter 2), with its real times.
const SOURCE = 'Gradient descent, how neural networks learn | Deep Learning Chapter 2';
export const QUIZ = {
  id: 'quiz-1', content_id: 'demo', title: 'How neural networks learn', dir: 'ltr', difficulty: 'medium',
  question_count: 5, attempts: [], attempts_count: 0, best_score: null, last_score: null,
  source_title: SOURCE, updated_at: '2026-12-10T10:00:00Z',
  questions: [
    q('q1', 'About how many weights and biases does the digit network have?', ['784', 'About 13,000', 'About 1.2 million', 'Exactly 10'], 1, 'Two hidden layers of 16 neurons on a 784-pixel input add up to about 13,000 weights and biases.', 75),
    q('q2', 'What does the cost function measure?', ['How many layers the network has', 'How long training takes', 'How lousy the network is across all training examples', 'How large the images are'], 2, 'It averages the squared errors over every training example into one number to make smaller.', 262),
    q('q3', 'Which way does the negative gradient point?', ['The direction that decreases the cost fastest', 'The direction that increases the cost fastest', 'Back toward the input layer', 'A random direction'], 0, 'The gradient points uphill. Its negative points downhill, so stepping that way lowers the cost fastest.', 446),
    q('q4', 'Why make each step proportional to the slope?', ['To train faster on a GPU', 'Steps shrink near the minimum, which helps avoid overshooting', 'It adds more hidden layers', 'It always finds the global minimum'], 1, 'As the slope flattens toward a minimum, the steps get smaller on their own.', 403),
    q('q5', 'What does the trained network do with a random noise image?', ['Spreads its answer evenly over all digits', 'Confidently gives a nonsense answer', 'Refuses to answer', 'Always outputs 0'], 1, 'Nothing in its cost function ever rewarded being unsure, so it answers with full confidence.', 901),
  ],
};

const card = (i: number, front: string, back: string, t: number) => ({
  id: `c${i}`, deck_id: 'set-1', position: i, front, back, src: { t }, due_at: '2026-12-10T10:00:00Z', reps: 0, lapses: 0,
  next: { again: 60, hard: 600, good: 86400, easy: 345600 },
});

export const CARDS = [
  card(1, 'How many input neurons does the digit network have?', '784: one for each pixel of the 28×28 image.', 25),
  card(2, 'What is MNIST?', 'A collection of tens of thousands of labeled handwritten digits used to train and test the network.', 143),
  card(3, 'What is the cost of one training example?', 'The sum of the squared differences between the network’s outputs and the values you wanted.', 236),
  card(4, 'What does the negative gradient tell you?', 'Which nudges to all the weights and biases lower the cost the fastest.', 516),
  card(5, 'What is gradient descent?', 'Repeatedly nudging the inputs of a function by some multiple of its negative gradient.', 609),
  card(6, 'Why do artificial neurons have continuous activations?', 'So the cost is smooth and gradient descent can take small steps downhill.', 609),
  card(7, 'What is a local minimum?', 'A valley of the cost function that is not necessarily the lowest one. Where you land depends on where you start.', 384),
  card(8, 'How accurate is the simple network on new images?', 'About 96%, and about 98% after a few tweaks to the hidden layers.', 782),
];

export const FLASH_SET = {
  id: 'set-1', content_id: 'demo', title: 'Gradient descent', dir: 'ltr', card_count: CARDS.length, due_count: 8, new_count: 8,
  cards: CARDS, source_title: SOURCE, updated_at: '2026-12-10T10:00:00Z',
};

export const DECK: Deck = normalizeDeck({
  v: 1, language: 'en', dir: 'ltr', theme: 'aurora', title: 'How neural networks learn', source: '3Blue1Brown · Deep Learning, Chapter 2',
  labels: { part: 'Part', vs: 'vs' },
  slides: [
    { id: 's1', layout: 'cover', kicker: 'Deep Learning · Chapter 2', title: 'How neural networks *learn*', subtitle: 'Cost functions, gradient descent, and what the hidden layers really pick up.', src: { t: 4 } },
    { id: 's2', layout: 'cards', title: 'Training in *three moves*', cards: [
      { icon: 'target', heading: 'Predict', text: 'Feed a digit through 784 inputs, two hidden layers and 10 outputs.', src: { t: 25 } },
      { icon: 'chart', heading: 'Measure', text: 'The cost adds up the squared errors, averaged over every example.', src: { t: 236 } },
      { icon: 'refresh', heading: 'Adjust', text: 'Step down the negative gradient, then repeat.', src: { t: 492 } }] },
    { id: 's3', layout: 'stat', value: '13,000', label: 'weights and biases to *tune*', context: 'Two hidden layers of 16 neurons on a 28×28 pixel input.', src: { t: 75 } },
    { id: 's4', layout: 'compare', title: 'Learning *vs* memorizing', src: { t: 1078 },
      left: { heading: 'Real labels', points: ['Slow start, then the cost drops fast', 'Finds a good minimum more easily', 'Works on images it has never seen'] },
      right: { heading: 'Shuffled labels', points: ['Still reaches the same training accuracy', 'Memorizes the noise', 'Learns nothing that carries over'] } },
    { id: 's5', layout: 'timeline', title: 'One *gradient descent* step', steps: [
      { label: 'Forward pass', text: 'Run every training image through the network', src: { t: 25 } },
      { label: 'Cost', text: 'Average the squared errors', src: { t: 262 } },
      { label: 'Gradient', text: 'Backpropagation finds every nudge', src: { t: 566 } },
      { label: 'Step', text: 'Move a little downhill and repeat', src: { t: 492 } }] },
  ],
});

// ---- the whole site (AppShot): library, a video with its transcript, slides
const daysAgo = (d: number) => new Date(Date.now() - d * 86400000).toISOString();
// Real 3Blue1Brown videos (titles checked with YouTube oEmbed), so thumbnails and the player are real.
export const MAIN_VIDEO = 'IHZwWFHWa-w';
export const MAIN_TITLE = 'Gradient descent, how neural networks learn | Deep Learning Chapter 2';
export const LIBRARY = [
  { id: 'demo', source_type: 'youtube', source_id: MAIN_VIDEO, url: `https://www.youtube.com/watch?v=${MAIN_VIDEO}`, title: MAIN_TITLE, updated_at: daysAgo(0), has_summary: true, notes_count: 4, highlights_count: 6, decks_count: 1 },
  { id: 'c2', source_type: 'pdf', source_id: 'cell-bio', url: '', title: 'Cell Biology · Chapter 4: Membranes and Transport', updated_at: daysAgo(1), has_summary: true, notes_count: 7, highlights_count: 12, decks_count: 0 },
  { id: 'c3', source_type: 'youtube', source_id: 'aircAruvnKk', url: 'https://www.youtube.com/watch?v=aircAruvnKk', title: 'But what is a neural network? | Deep learning chapter 1', updated_at: daysAgo(2), has_summary: true, notes_count: 2, highlights_count: 3, decks_count: 1 },
  { id: 'c4', source_type: 'webpage', source_id: 'w4', url: 'https://example.org/how-memory-works', title: 'How Memory Works: Encoding, Storage and Retrieval', updated_at: daysAgo(3), has_summary: true, notes_count: 1, highlights_count: 5, decks_count: 0 },
  { id: 'c5', source_type: 'youtube', source_id: 'Ilg3gGewQ5U', url: 'https://www.youtube.com/watch?v=Ilg3gGewQ5U', title: 'Backpropagation, intuitively | Deep Learning Chapter 3', updated_at: daysAgo(4), has_summary: true, notes_count: 3, highlights_count: 8, decks_count: 1 },
  { id: 'c6', source_type: 'pdf', source_id: 'p6', url: '', title: 'Linear Algebra Lecture Notes · Eigenvalues', updated_at: daysAgo(5), has_summary: true, notes_count: 5, highlights_count: 2, decks_count: 0 },
  { id: 'c7', source_type: 'youtube', source_id: 'WUvTyaaNkzM', url: 'https://www.youtube.com/watch?v=WUvTyaaNkzM', title: 'The essence of calculus', updated_at: daysAgo(8), has_summary: true, notes_count: 0, highlights_count: 4, decks_count: 0 },
  { id: 'c8', source_type: 'youtube', source_id: 'fNk_zzaMoSs', url: 'https://www.youtube.com/watch?v=fNk_zzaMoSs', title: 'Vectors | Chapter 1, Essence of linear algebra', updated_at: daysAgo(10), has_summary: true, notes_count: 2, highlights_count: 0, decks_count: 0 },
  { id: 'c9', source_type: 'webpage', source_id: 'w9', url: 'https://example.org/climate', title: 'The Carbon Cycle, Explained Simply', updated_at: daysAgo(12), has_summary: true, notes_count: 0, highlights_count: 3, decks_count: 0 },
];

export const TRANSCRIPT = TRANSCRIPT_JSON as { text: string; start_seconds: number }[];

export const SUMMARY_GD = `## Overview
For a neural network, learning means finding the weights and biases that make a cost function as small as possible. This chapter builds that cost function, explains gradient descent, and checks how well the digit-reading network really does. 0:04

## The setup
- The network reads 28×28 pixel handwritten digits: **784 input neurons**, two hidden layers of 16, and 10 outputs. 0:25
- That gives about **13,000 weights and biases** to tune, starting from random values. 1:15
- It trains on the MNIST database, tens of thousands of labeled digits. 2:23

## The cost function
- For one example, the **cost** adds up the squared differences between the outputs and the values you wanted. 3:56
- Averaged over every training example, it measures how lousy the network is. 4:22

## Gradient descent
- The **negative gradient** points in the direction that lowers the cost fastest. 7:26
- Training repeats one move: compute the gradient, take a small step downhill. 8:12
- Steps proportional to the slope shrink near a minimum, which helps avoid overshooting. 6:43
- **Backpropagation**, the next chapter, is how that gradient is computed. 9:26

## Key points
- A network “learning” just means minimizing a cost function.
- The size of each gradient component shows which weights matter most.
- The simple network gets about 96% of new images right, yet its hidden layers don’t find the edges and patterns we hoped for.
`;

export const DETAIL = {
  id: 'demo', url: `https://www.youtube.com/watch?v=${MAIN_VIDEO}`, title: MAIN_TITLE,
  summary: { id: 's1', type: 'detailed', text: SUMMARY_GD },
  notes: [
    { id: 'n1', body: 'Cost = squared errors averaged over ALL training examples. Learning = making this one number smaller.', start_seconds: 262, source_text: null, created_at: daysAgo(0) },
    { id: 'n2', body: 'Steps proportional to the slope get smaller near the minimum, so less overshooting.', start_seconds: 403, source_text: null, created_at: daysAgo(0) },
  ],
  highlights: [
    { id: 'h1', selected_text: 'taking the negative of that gradient gives you the direction to step that decreases the function most quickly', color: 'yellow', anchor_data: { start_seconds: '446', end_seconds: '470' }, created_at: daysAgo(0) },
    { id: 'h2', selected_text: 'take a small step downhill, and repeat that over and over', color: 'green', anchor_data: { start_seconds: '492', end_seconds: '515' }, created_at: daysAgo(0) },
  ],
  conversations: [],
  transcript: { language: 'en', segments: TRANSCRIPT },
};

export const SAVED_DECK = { id: 'deck-1', content_id: 'demo', revision: 3, source_type: 'youtube', source_id: MAIN_VIDEO, source_url: `https://www.youtube.com/watch?v=${MAIN_VIDEO}`, deck: DECK, slide_count: DECK.slides.length, updated_at: daysAgo(0) };

export const PDF_SUMMARY = `## Overview
The cell membrane is a phospholipid bilayer only two molecules thick. Its oily core lets small nonpolar molecules through and blocks ions and large polar ones, so proteins in the membrane handle the rest of the traffic.

## Passive transport
- Molecules move **down their concentration gradient**, with no energy spent.
- **Simple diffusion** for O₂ and CO₂, **facilitated diffusion** through channel and carrier proteins.
- **Osmosis** moves water toward the side with more dissolved solutes, often through aquaporins.

## Active transport
- Moving molecules **against** their gradient costs energy, usually ATP.
- The **sodium–potassium pump** sends 3 Na⁺ out and brings 2 K⁺ in per ATP. Nerve signals depend on it.

## Key points
- The membrane is selectively permeable: structure decides most of what crosses.
- Passive transport is free; active transport pays with ATP or with another gradient.
- Large particles move in vesicles: endocytosis in, exocytosis out.
`;

export const PDF_DETAIL = {
  id: 'c2', url: '', title: 'Cell Biology · Chapter 4: Membranes and Transport', page_count: 2,
  summary: { id: 's2', type: 'detailed', text: PDF_SUMMARY },
  notes: [{ id: 'pn1', body: 'Na⁺/K⁺ pump: 3 out, 2 in, 1 ATP. Likely exam question.', start_seconds: null, source_text: 'Each cycle it uses one ATP to push three sodium ions out of the cell and bring two potassium ions in.', created_at: daysAgo(1) }],
  highlights: [], conversations: [], transcript: null, has_cloud_file: true, cloud_storage_configured: true,
};
