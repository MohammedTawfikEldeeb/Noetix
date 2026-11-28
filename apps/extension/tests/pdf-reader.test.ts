import { describe, expect, it } from 'vitest';
import { buildStream, findSpan, type TextSpan } from '../features/pdf/reader/text-match';
import {
  classifyPage,
  isReaderHome,
  isReaderTab,
  isUploadedPdfUrl,
  readerSource,
  readerSourceParam,
  uploadedPdfId,
  uploadedPdfUrl,
} from '../shared/utils/url';

/** The text a span covers, rebuilt from the text-layer chunks it points into. */
function covered(chunks: string[], span: TextSpan | null): string | null {
  if (!span) return null;
  const { start, end } = span;
  if (start.chunk === end.chunk) return chunks[start.chunk]!.slice(start.offset, end.offset);
  return [chunks[start.chunk]!.slice(start.offset), ...chunks.slice(start.chunk + 1, end.chunk), chunks[end.chunk]!.slice(0, end.offset)].join('|');
}

describe('finding a highlight in the text layer', () => {
  const chunks = ['Value vector (V) -- actual value of the ', 'previous token', 'Q . V score -- if high, use more of the page’s content', 'Multilayer percep-', 'tron (MLP) module'];

  it('matches across spans, ignoring spacing and case', () => {
    const span = findSpan(buildStream(chunks), { exact: 'actual value of the previous token q . v score' });
    expect(covered(chunks, span)).toBe('actual value of the |previous token|Q . V score');
  });

  it('matches a word hyphenated over two lines, and ligatures', () => {
    expect(covered(chunks, findSpan(buildStream(chunks), { exact: 'Multilayer perceptron (MLP)' }))).toBe('Multilayer percep-|tron (MLP)');
    const ligature = ['the ﬁnal oﬃce'];
    expect(covered(ligature, findSpan(buildStream(ligature), { exact: 'final office' }))).toBe('ﬁnal oﬃce');
  });

  it('uses the saved surroundings to pick the right occurrence', () => {
    const repeated = ['first the model here. later the model there.'];
    const span = findSpan(buildStream(repeated), { exact: 'the model', prefix: 'here. later ', suffix: ' there.' });
    expect(span?.start.offset).toBe(repeated[0]!.lastIndexOf('the model'));
  });

  it('does not paint a short passage on a page where its surroundings never match', () => {
    const otherPage = ['an unrelated page that also says the model somewhere'];
    expect(findSpan(buildStream(otherPage), { exact: 'the model', prefix: 'here. later ', suffix: ' there.' })).toBeNull();
    // Without saved surroundings (right-click highlights) the text alone decides.
    expect(findSpan(buildStream(otherPage), { exact: 'the model' })).not.toBeNull();
  });

  it('paints both halves of a passage that runs onto the next page', () => {
    const passage = 'retrieval augmented generation combines a retriever with a generator model';
    const first = ['Intro text. Retrieval augmented generation combines'];
    const second = ['a retriever with a generator model, and more follows here.'];
    expect(covered(first, findSpan(buildStream(first), { exact: passage }))).toBe('Retrieval augmented generation combines');
    expect(covered(second, findSpan(buildStream(second), { exact: passage }))).toBe('a retriever with a generator model');
  });

  it('finds nothing for text that is not there', () => {
    expect(findSpan(buildStream(chunks), { exact: 'quantum chromodynamics in detail' })).toBeNull();
    expect(findSpan(buildStream([]), { exact: 'anything' })).toBeNull();
  });
});

describe('the reader address', () => {
  const src = 'https://example.com/book.pdf';
  const reader = `chrome-extension://abcdef/reader.html?src=${encodeURIComponent(src)}#page=4`;

  it('stands for the PDF it shows', () => {
    expect(readerSource(reader)).toBe(src);
    expect(classifyPage(reader, 'book.pdf')).toEqual({ url: src, title: 'book.pdf', type: 'pdf' });
  });

  it('only opens web and local files', () => {
    expect(readerSourceParam('javascript:alert(1)')).toBeNull();
    expect(readerSourceParam('data:text/html,x')).toBeNull();
    expect(readerSourceParam('chrome://settings')).toBeNull();
    expect(readerSource('https://evil.example/reader.html?src=https://a.com/b.pdf')).toBeNull();
    expect(readerSourceParam('file:///C:/a.pdf')).toBe('file:///C:/a.pdf');
  });

  it('recognizes uploaded local PDFs and the reader upload hub', () => {
    const hash = 'a'.repeat(64);
    const localUrl = uploadedPdfUrl(hash, 'Lecture Notes.pdf');
    expect(localUrl).toBe(`noetix-pdf://local/${hash}/Lecture%20Notes.pdf`);
    expect(uploadedPdfId(localUrl)).toBe(hash);
    expect(isUploadedPdfUrl(localUrl)).toBe(true);
    expect(readerSourceParam(localUrl)).toBe(localUrl);

    expect(uploadedPdfId('noetix-pdf://other/' + hash)).toBeNull();
    expect(uploadedPdfId('noetix-pdf://local/not-a-hash/doc.pdf')).toBeNull();
    expect(readerSourceParam('noetix-pdf://local/short/doc.pdf')).toBeNull();

    const homeUrl = 'chrome-extension://abcdef/reader.html';
    expect(isReaderTab(homeUrl)).toBe(true);
    expect(isReaderHome(homeUrl)).toBe(true);
    expect(classifyPage(homeUrl, '')).toEqual({ url: homeUrl, title: 'Noetix PDF Reader', type: 'pdf-upload' });

    const openedUrl = `${homeUrl}?src=${encodeURIComponent(localUrl)}`;
    expect(isReaderTab(openedUrl)).toBe(true);
    expect(isReaderHome(openedUrl)).toBe(false);
    expect(classifyPage(openedUrl, '')).toEqual({ url: localUrl, title: 'Lecture Notes.pdf', type: 'pdf' });
  });
});
