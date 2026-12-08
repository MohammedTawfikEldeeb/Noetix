/** The text of the four feature pages. Their titles and descriptions for search are in src/seo.ts. */
export type FeatureId = 'youtube' | 'pdf' | 'web' | 'export';

export interface FeatureContent {
  id: FeatureId;
  path: string;
  /** How other pages link here. */
  name: string;
  kicker: string;
  heading: string;
  lead: string;
  demoLabel: string;
  steps: { title: string; text: string }[];
  detailsTitle: string;
  details: { title: string; text: string }[];
  faq: [question: string, answer: string][];
}

export const FEATURES: FeatureContent[] = [
  {
    id: 'youtube',
    path: '/youtube-summarizer',
    name: 'YouTube summarizer',
    kicker: 'YOUTUBE SUMMARIZER FOR CHROME',
    heading: 'Summarize any YouTube video that has a transcript',
    lead: 'Noetix reads the transcript and writes the summary next to the video. Search what was said, highlight the lines that matter, ask questions, and save notes at the exact second.',
    demoLabel: 'Live demo · hover the button on the video',
    steps: [
      { title: 'Open a video', text: 'A small Noetix button sits on the YouTube player. It opens Summary, Transcript, Highlight, Chat and Create note.' },
      { title: 'Read the summary', text: 'You get an overview and the key takeaways. Choose a concise summary, a deep dive, or a timestamp walkthrough that follows the transcript in order.' },
      { title: 'Jump to the part you need', text: 'Click a timestamp in the transcript or in an answer, and the video goes to that moment.' },
    ],
    detailsTitle: 'More than a summary',
    details: [
      { title: 'Searchable transcript', text: 'Find a word in a long lecture, or filter the transcript by chapter.' },
      { title: 'Answers with timestamps', text: 'Ask about the video and check each answer against the moment it came from.' },
      { title: 'Timestamped notes', text: 'Draft a note with AI from the nearby transcript, or write your own. The time is saved with it.' },
      { title: 'Highlights on the transcript', text: 'Select a passage, pick one of seven colors and add a note. Press a highlight’s time to return to that moment.' },
    ],
    faq: [
      ['Does it work on every YouTube video?', 'It works on videos with an available transcript. Some videos, including some very long ones, may not work.'],
      ['Can I get the summary in another language?', 'Yes. Choose the language Noetix writes in, including Arabic, Spanish, French and German, or let it follow the language of the source.'],
      ['Is it free?', 'Yes. Every new account starts with 7 days of Pro, no card needed. After that the Free plan includes 5 summaries a week, shared between videos, web pages and PDFs, a monthly number of transcripts, and unlimited highlights and notes. Paid plans raise the limits.'],
      ['Can I highlight a YouTube transcript?', 'Yes. Press Highlight on the video, select a passage and pick a color. Your highlights are saved to your account, show up in your Library on this site and can be exported.'],
      ['Can I keep the transcript and notes?', 'Yes. Export the summary, the transcript, your notes or everything at once to Notion, Obsidian, Markdown or plain text.'],
      ['Does Noetix read my YouTube history?', 'No. It only processes the video you open it on.'],
    ],
  },
  {
    id: 'pdf',
    path: '/pdf-summarizer',
    name: 'PDF summarizer',
    kicker: 'AI PDF SUMMARIZER',
    heading: 'Summarize a PDF and chat with it, page by page',
    lead: 'Open a PDF from the web or upload one from your computer. Summaries and answers point to page numbers, so you can check the source in one click.',
    demoLabel: 'Live demo · highlight a line, then press a page number',
    steps: [
      { title: 'Open or upload the PDF', text: 'Use Noetix on a PDF in Chrome, or drop a file into Noetix Reader without changing any browser setting.' },
      { title: 'Get the summary', text: 'Read the main points first, then follow the page numbers to the parts that matter to you.' },
      { title: 'Ask your questions', text: 'Ask about the whole document, or select a passage and ask about exactly that.' },
    ],
    detailsTitle: 'Made for studying and research',
    details: [
      { title: 'Highlights on the page', text: 'Mark passages in seven colors in Noetix Reader. Each one is kept in the Highlights tab.' },
      { title: 'Answers that cite pages', text: 'Click a page reference to open that page and read the original words.' },
      { title: 'Long documents', text: 'Paid plans read PDFs of up to 2,000 pages, with deep Q&A across the document.' },
    ],
    faq: [
      ['Which PDFs can it read?', 'PDFs up to 150 MB. Scanned pages are read in the extension on paid plans and the Pro trial.'],
      ['How long can the PDF be?', 'Up to 50 pages on the Free plan and up to 2,000 pages on paid plans.'],
      ['Can I use a PDF saved on my computer?', 'Yes. Upload it into Noetix Reader. To use local files in Chrome’s own viewer instead, turn on “Allow access to file URLs” for Noetix.'],
      ['Do PDF summaries have their own limit?', 'No. They share one allowance with video and web page summaries. The Free plan includes 5 a week.'],
      ['Can I export my PDF notes?', 'Yes, to Notion, Obsidian, Markdown or plain text.'],
    ],
  },
  {
    id: 'web',
    path: '/web-page-summarizer',
    name: 'Web page summarizer',
    kicker: 'WEB PAGE SUMMARIZER AND HIGHLIGHTER',
    heading: 'Summarize a web page and highlight what matters',
    lead: 'Noetix opens in Chrome’s side panel, beside the article you are reading. Get the key points, highlight passages and ask questions without leaving the page.',
    demoLabel: 'Live demo · the real layout, try it',
    steps: [
      { title: 'Open Noetix on the page', text: 'Click the toolbar icon and allow access to the site when Chrome asks. The side panel opens next to the article.' },
      { title: 'Summarize the page or a passage', text: 'Get an overview with key takeaways and a reading time, or select one paragraph and summarize only that.' },
      { title: 'Highlight, note or ask', text: 'Select text and a small toolbar appears, with seven colors, notes and questions.' },
    ],
    detailsTitle: 'Your reading, kept in one place',
    details: [
      { title: 'Highlights that are saved', text: 'Every passage goes to the Highlights tab with its color, and to your Library on this site.' },
      { title: 'Notes from a selection', text: 'Draft a note with AI or write it yourself. Notes save automatically and stay editable.' },
      { title: 'Questions about the page', text: 'Press Ask and the passage is quoted into the chat, so the answer stays tied to what you read.' },
    ],
    faq: [
      ['Does it work on every website?', 'It works on web pages with readable text. Some browser pages, like the Chrome Web Store, can’t be opened by extensions.'],
      ['Can I summarize only part of an article?', 'Yes. Select the text and choose Summarize in the toolbar that appears.'],
      ['Does it track the sites I visit?', 'Noetix does not scan your browsing history. It processes the page you open it on.'],
      ['Where are my highlights saved?', 'In your Noetix account. You can find them again in the side panel and in your Library on this site.'],
      ['Can I choose how long the summary is?', 'Yes. Pick a concise summary or a deep dive, and change it any time.'],
    ],
  },
  {
    id: 'export',
    path: '/notion-obsidian-export',
    name: 'Notion and Obsidian export',
    kicker: 'EXPORT TO NOTION AND OBSIDIAN',
    heading: 'Send YouTube, web and PDF notes to Notion or Obsidian',
    lead: 'Export summaries, transcripts, highlights and notes to the tools you already use. Noetix keeps a tidy folder for each source.',
    demoLabel: 'Live demo · switch destination and contents',
    steps: [
      { title: 'Connect once', text: 'Connect your Notion workspace or set up Obsidian. Markdown and plain text need no setup.' },
      { title: 'Choose what to send', text: 'Pick the summary, the transcript, your notes, or everything at once.' },
      { title: 'Export', text: 'The result lands under Noetix, in YouTube, Web Pages or PDFs.' },
    ],
    detailsTitle: 'What arrives in each tool',
    details: [
      { title: 'Notion', text: 'A page for each video, article or PDF, with sub-pages for the sections you picked.' },
      { title: 'Obsidian', text: 'A Markdown note with properties you can search: title, tags, content_type and source_url.' },
      { title: 'Markdown and plain text', text: 'A .md or .txt file you can open anywhere. Unlimited on every plan.' },
    ],
    faq: [
      ['Is Notion and Obsidian export free?', 'Yes. It is unlimited on every plan, Free included.'],
      ['What happens if I export the same item twice?', 'Exporting again with the same name replaces the previous export, so you don’t end up with duplicates.'],
      ['Can I export a YouTube transcript?', 'Yes, on its own or together with the summary and your notes.'],
      ['Can I export without Notion or Obsidian?', 'Yes. Download Markdown or plain text files on any plan.'],
    ],
  },
];
