// What search engines and link previews see for each public page.
//
// The site is a single-page app, so without this every URL would serve the home page's <head>.
// vite.config.ts writes one HTML file per page at build time (its own title, description,
// canonical, Open Graph tags, JSON-LD and readable content), and App.tsx keeps the same
// title, description and canonical when people move between pages in the browser.
// No browser APIs here: the build imports this file in Node.

export const SITE = 'https://noetixhub.com';

export type SeoSection = { heading: string; points: string[] };

export type SeoPage = {
  path: string;
  title: string;
  description: string;
  /** Readable page content for crawlers; the app replaces it once it starts. */
  h1?: string;
  intro?: string;
  sections?: SeoSection[];
  /** Pages people may land on from search, linked from every page's content. */
  inSitemap: boolean;
  priority?: number;
};

const STUDY_TOOLS: SeoSection = {
  heading: 'Every study tool in one place',
  points: [
    'Summaries with clickable timestamps or page numbers: quick, detailed or by section.',
    'Chat with your source. Every answer cites the moment or page it came from.',
    'Quizzes of 5, 10 or 15 questions, easy to hard, with an explanation for each answer.',
    'Flashcards with spaced review that shows what is due today.',
    'Slide decks in 10 themes. Edit them, present them, or download a PPTX.',
    'Notes and highlights, exported to Notion, Obsidian, Markdown, Word or PDF.',
  ],
};

const CREDITS: SeoSection = {
  heading: 'Start free',
  points: [
    'Sign up free and get 100 credits. No card needed.',
    'A summary or a chat message costs 1 credit, a quiz or flashcard set 2, a slide deck 3.',
    'Paid plans add monthly credits, long PDFs up to 2,000 pages and stronger AI models.',
  ],
};

export const SEO_PAGES: SeoPage[] = [
  {
    path: '/',
    title: 'Noetix: Study Anything with AI | YouTube & PDF Summaries',
    description:
      'Study anything with AI. Turn YouTube videos and PDFs into summaries, notes, quizzes, flashcards and slides, and chat with them. Sign up free and get 100 credits.',
    h1: 'Study with anything.',
    intro:
      'Noetix turns YouTube videos and PDFs into summaries, notes, quizzes, flashcards and slides in one place, in 10 languages.',
    sections: [STUDY_TOOLS, CREDITS],
    inSitemap: true,
    priority: 1,
  },
  {
    path: '/youtube',
    title: 'AI YouTube Summarizer with Timestamps & Quizzes | Noetix',
    description:
      'Paste a YouTube link and get a summary with clickable timestamps, the full searchable transcript, answers to your questions, a quiz, flashcards and slides.',
    h1: 'Summarize any YouTube video with AI',
    intro:
      'Paste a YouTube link. Noetix reads the transcript and turns the video into something you can study, right next to the player.',
    sections: [
      {
        heading: 'What you get from a video',
        points: [
          'A summary whose points carry timestamps. Click one to jump to that moment.',
          'The full transcript, searchable, following the video as it plays.',
          'Ask anything about the video and get answers that point to the second they came from.',
          'A quiz and a flashcard set built from what was said.',
          'A slide deck from the lecture, ready to present or download.',
          'Notes and highlights saved with their time in the video.',
        ],
      },
      CREDITS,
    ],
    inSitemap: true,
    priority: 0.9,
  },
  {
    path: '/pdf',
    title: 'Chat with PDF & AI PDF Summarizer | Noetix',
    description:
      'Upload a PDF to read it, summarize it and chat with it. Answers cite the page. Make quizzes, flashcards and slides from lecture notes, papers and books.',
    h1: 'Read, summarize and chat with your PDFs',
    intro:
      'Upload lecture notes, a paper or a book. Noetix opens it in a reader with a study panel beside every page.',
    sections: [
      {
        heading: 'Study a PDF, page by page',
        points: [
          'A summary with page numbers you can click.',
          'Chat with the PDF. Every answer tells you which page it came from.',
          'Highlights and notes on the page, saved to your library.',
          'Quizzes, flashcards and slides from the whole document.',
          'Scanned PDFs are read with OCR.',
          'Paid plans read long PDFs up to 2,000 pages and keep them on every device.',
        ],
      },
      CREDITS,
    ],
    inSitemap: true,
    priority: 0.9,
  },
  {
    path: '/slides',
    title: 'AI Presentation Maker from YouTube & PDF | Noetix',
    description:
      'Make a slide deck with AI from a YouTube video, a PDF or your own text. Pick one of 10 themes, edit any slide, present in the browser or download a PPTX.',
    h1: 'Make slides from anything',
    intro:
      'Give Noetix a YouTube video, a PDF or a topic and it writes a full deck: cover, key points, numbers, comparisons and timelines.',
    sections: [
      {
        heading: 'From source to deck',
        points: [
          'Slides from a YouTube video, a PDF or text you paste.',
          '10 designed themes, with your own logo and colors.',
          'Edit any text on a slide, or ask the AI to make it shorter, simpler or more detailed.',
          'Present full screen in the browser, or download a PowerPoint (PPTX) or PDF.',
          'Every slide links back to the moment or page it came from.',
        ],
      },
      CREDITS,
    ],
    inSitemap: true,
    priority: 0.9,
  },
  {
    path: '/web',
    title: 'Summarize Web Pages with AI: Noetix Browser Extension',
    description:
      'Summarize any article or web page, chat with it, highlight it and save it to your Noetix library with the Noetix browser extension for Chrome, Edge and Firefox.',
    h1: 'Study any web page',
    intro: 'The Noetix browser extension opens a study panel next to any article or page you read.',
    sections: [
      {
        heading: 'On every page you read',
        points: [
          'A summary of the article, and answers to your questions about it.',
          'Highlights and notes that come back when you return to the page.',
          'Everything saved to the same library as your videos and PDFs.',
        ],
      },
    ],
    inSitemap: true,
    priority: 0.7,
  },
  {
    path: '/pricing',
    title: 'Pricing: Start Free, Plans from $5 a Month | Noetix',
    description:
      'Start free with 100 credits. Plans from $5 a month add monthly credits, long PDFs and stronger AI models. Credit packs never expire. Prices in US dollars.',
    h1: 'One balance for everything you study',
    intro:
      'Every AI action uses credits, and you see the price on the button before you click. Plans refill each month; cancel any time.',
    sections: [
      {
        heading: 'Plans',
        points: [
          'Free: 20 credits a month.',
          'Starter: $5 a month, 500 credits.',
          'Pro: $15 a month, 1,500 credits.',
          'Ultimate: $26 a month, 3,000 credits.',
          'Credit packs from $3 that never expire.',
        ],
      },
    ],
    inSitemap: true,
    priority: 0.8,
  },
  {
    path: '/contact',
    title: 'Contact Noetix',
    description: 'Questions, feedback or billing help: reach the Noetix team at support@noetixhub.com.',
    inSitemap: true,
    priority: 0.3,
  },
  { path: '/privacy', title: 'Privacy Policy | Noetix', description: 'How Noetix collects, uses and protects your data.', inSitemap: true, priority: 0.2 },
  { path: '/terms', title: 'Terms of Service | Noetix', description: 'The terms for using Noetix and its browser extension.', inSitemap: true, priority: 0.2 },
  { path: '/refund', title: 'Refund Policy | Noetix', description: 'When and how Noetix refunds plans and credit packs.', inSitemap: true, priority: 0.2 },
  { path: '/login', title: 'Sign in | Noetix', description: 'Sign in to Noetix with Google and get 100 free credits.', inSitemap: false },
];

export function seoFor(path: string): SeoPage | undefined {
  const clean = path.length > 1 ? path.replace(/\/+$/, '') : path;
  return SEO_PAGES.find((p) => p.path === clean);
}

/** Structured data for the home page: the product, its free start and its price range. */
export function jsonLd(page: SeoPage): object[] {
  const org = { '@type': 'Organization', '@id': `${SITE}/#org`, name: 'Noetix', url: SITE, logo: `${SITE}/icon-192.png`, email: 'support@noetixhub.com' };
  const app = {
    '@type': 'SoftwareApplication',
    '@id': `${SITE}/#app`,
    name: 'Noetix',
    url: SITE,
    applicationCategory: 'EducationalApplication',
    operatingSystem: 'Web, Chrome, Edge, Firefox',
    description: SEO_PAGES[0]!.description,
    publisher: { '@id': `${SITE}/#org` },
    offers: { '@type': 'AggregateOffer', priceCurrency: 'USD', lowPrice: '0', highPrice: '26', offerCount: 4 },
    featureList: STUDY_TOOLS.points.join(' '),
  };
  const site = { '@type': 'WebSite', '@id': `${SITE}/#site`, name: 'Noetix', url: SITE, publisher: { '@id': `${SITE}/#org` } };
  const crumbs =
    page.path === '/'
      ? null
      : {
          '@type': 'BreadcrumbList',
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: 'Noetix', item: SITE },
            { '@type': 'ListItem', position: 2, name: page.h1 ?? page.title.split(' | ')[0], item: `${SITE}${page.path}` },
          ],
        };
  return [
    { '@context': 'https://schema.org', '@graph': page.path === '/' ? [org, site, app] : page.path === '/pricing' ? [org, app, crumbs] : [org, crumbs].filter(Boolean) },
  ];
}
