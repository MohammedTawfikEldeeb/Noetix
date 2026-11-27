import { describe, expect, it } from 'vitest';
import { classifyPage, isPdfUrl, pdfFileName } from '../shared/utils/url';
import { parseResourceKey } from '../features/content/types/content.types';
import {
  citationPage,
  estimateTokens,
  findPageOfText,
  flattenOutline,
  isSmallPdf,
  pagedText,
  pageTextFromItems,
  PAGE_CITATION,
  urlAtPage,
} from '../features/pdf/utils/pdf-text';

describe('PDF tabs', () => {
  it('classifies web and local PDFs by their path', () => {
    expect(classifyPage('https://geoffmazeroff.com/wp-content/uploads/2025/09/AI-Engineering.pdf', '').type).toBe('pdf');
    expect(classifyPage('file:///C:/Users/me/Downloads/Book%20One.PDF', '').type).toBe('pdf');
    expect(classifyPage('https://example.com/doc.pdf#page=4', 'Doc').type).toBe('pdf');
    expect(classifyPage('https://example.com/article', 'Article').type).toBe('webpage');
    expect(classifyPage('file:///C:/notes.txt', '').type).toBe('unsupported');
    expect(classifyPage('https://www.youtube.com/watch?v=dQw4w9WgXcQ', '').type).toBe('youtube');
  });

  it('names an untitled PDF after its file', () => {
    expect(classifyPage('file:///C:/Users/me/Book%20One.pdf', '').title).toBe('Book One.pdf');
    expect(pdfFileName('https://example.com/a/b/report.pdf?x=1')).toBe('report.pdf');
    expect(isPdfUrl('chrome://settings')).toBe(false);
  });

  it('accepts pdf resource keys', () => {
    expect(parseResourceKey(`pdf:${'a'.repeat(64)}`)).toEqual({ sourceType: 'pdf', sourceId: 'a'.repeat(64) });
  });
});

describe('PDF text', () => {
  it('joins pdf.js items into lines without gluing words together', () => {
    expect(pageTextFromItems([
      { str: 'Chapter', hasEOL: false }, { str: '1', hasEOL: true },
      { str: 'Foundation  models ', hasEOL: false }, { str: 'are big.', hasEOL: true },
      { str: '', hasEOL: true },
    ])).toBe('Chapter 1\nFoundation models are big.');
  });

  it('sizes PDFs like the backend does', () => {
    expect(estimateTokens('abcd')).toBe(1);
    expect(estimateTokens('مرحبا')).toBe(3);
    const normalPage = 'A normal page line with some words in it for testing. '.repeat(36); // ~500 tokens
    expect(isSmallPdf(Array(5).fill(normalPage))).toBe(true);
    expect(isSmallPdf(Array(15).fill(normalPage))).toBe(false);
  });

  it('marks pages for prompts and skips empty ones', () => {
    expect(pagedText(['one', '', 'three'])).toBe('[Page 1]\none\n\n[Page 3]\nthree');
  });

  it('flattens the outline depth-first and keeps children of page-less entries', () => {
    expect(flattenOutline([
      { title: 'Part I', page: null, items: [{ title: ' Chapter 1 ', page: 3 }, { title: 'Chapter 2', page: 20, items: [{ title: '2.1', page: 22 }] }] },
      { title: 'Index', page: 400 },
    ])).toEqual([
      { title: 'Chapter 1', page: 3, depth: 1 },
      { title: 'Chapter 2', page: 20, depth: 1 },
      { title: '2.1', page: 22, depth: 2 },
      { title: 'Index', page: 400, depth: 0 },
    ]);
  });

  it('recognises page citations and the page they point to', () => {
    expect(citationPage('(p. 12)')).toBe(12);
    expect(citationPage('(pp. 41–42)')).toBe(41);
    expect(citationPage('(p. 3, 7)')).toBe(3);
    expect(citationPage('(ص. 9)')).toBe(9);
    expect(citationPage('(see above)')).toBeNull();
    expect('as shown (p. 5) and (pp. 6-7)'.split(new RegExp(`(${PAGE_CITATION.source})`)).filter((part) => citationPage(part) !== null)).toEqual(['(p. 5)', '(pp. 6-7)']);
  });

  it('opens the viewer at a page, replacing any previous page', () => {
    expect(urlAtPage('https://example.com/a.pdf#page=2', 9)).toBe('https://example.com/a.pdf#page=9');
    expect(urlAtPage('file:///C:/b.pdf', 3)).toBe('file:///C:/b.pdf#page=3');
  });
});

describe('PDF highlights', () => {
  const pages = ['Introduction to the book.', 'Retrieval augmented gen-\neration combines a retriever\nwith a generator.', 'The final chapter closes the discussion with open questions.'];

  it('finds the page of a selection despite line breaks and hyphenation', () => {
    expect(findPageOfText(pages, 'augmented generation combines a retriever with a')).toBe(2);
  });

  it('finds a passage that runs onto the next page by its opening', () => {
    expect(findPageOfText(pages, 'The final chapter closes the discussion with open questions. And then text from a following page')).toBe(3);
  });

  it('says nothing when the text is not found', () => {
    expect(findPageOfText(pages, 'quantum chromodynamics')).toBeNull();
    expect(findPageOfText(pages, '   ')).toBeNull();
  });
});
