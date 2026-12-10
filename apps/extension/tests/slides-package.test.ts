import { describe, expect, it } from 'vitest';
import {
  LAYOUTS,
  THEMES,
  directionFor,
  displayUnits,
  findInDeck,
  fontKeysFor,
  formatTimestamp,
  getField,
  normalizeDeck,
  previewDeck,
  replaceInDeck,
  setField,
  slideHtml,
  frameHtml,
  textFields,
  writePdf,
  SLIDES_CSS,
  type Deck,
} from '@noetix/slides';
import { SAMPLE_DECK_AR, SAMPLE_DECK_EN } from '@noetix/slides/fixtures';
import { highlightCode, isolate, rich } from '@noetix/slides/text';

const fieldPaths = (html: string) => [...html.matchAll(/data-field="([^"]+)"/g)].map((match) => match[1]!);

describe('slide schema', () => {
  it('reads Arabic, Persian, Hebrew and Urdu right to left', () => {
    expect(directionFor('ar')).toBe('rtl');
    expect(directionFor('ar-EG')).toBe('rtl');
    expect(directionFor('fa')).toBe('rtl');
    expect(directionFor('en')).toBe('ltr');
    expect(directionFor('arn')).toBe('ltr');
  });

  it('counts wide characters twice', () => {
    expect(displayUnits('Rust')).toBe(4);
    expect(displayUnits('東京')).toBe(4);
    expect(displayUnits('한국')).toBe(4);
  });

  it('formats timestamps', () => {
    expect(formatTimestamp(0)).toBe('0:00');
    expect(formatTimestamp(75)).toBe('1:15');
    expect(formatTimestamp(3725)).toBe('1:02:05');
  });

  it('the fixtures cover every layout', () => {
    expect(new Set(SAMPLE_DECK_EN.slides.map((slide) => slide.layout))).toEqual(new Set(LAYOUTS));
    expect(new Set(SAMPLE_DECK_AR.slides.map((slide) => slide.layout))).toEqual(new Set(LAYOUTS));
  });
});

describe('normalizeDeck', () => {
  it('keeps a well-formed deck as it is', () => {
    expect(normalizeDeck(SAMPLE_DECK_EN)).toEqual(SAMPLE_DECK_EN);
    expect(normalizeDeck(SAMPLE_DECK_AR)).toEqual(SAMPLE_DECK_AR);
  });

  it('drops unknown layouts, repairs fields and gives duplicate ids new ones', () => {
    const deck = normalizeDeck({
      title: 'T', language: 'ar-EG', theme: 'neon',
      slides: [
        { id: 'a', layout: 'hologram', title: 'x' },
        { id: 'a', layout: 'bullets', title: 5, bullets: [{ text: 'one', src: { t: -3 } }, { text: 'two', src: { t: 12.7 } }, 'bad'] },
        { id: 'a', layout: 'cards', title: 'c', cards: [{ icon: 'not-an-icon', heading: 'h', text: 't' }] },
        null,
      ],
    });
    expect(deck.dir).toBe('rtl');
    expect(deck.theme).toBe('aurora');
    expect(deck.labels).toEqual({ part: 'Part', vs: 'vs' });
    expect(deck.slides).toHaveLength(2);
    const [bullets, cards] = deck.slides;
    expect(bullets).toMatchObject({ id: 'a', layout: 'bullets', title: '5', bullets: [{ text: 'one' }, { text: 'two', src: { t: 12 } }] });
    expect(cards!.id).not.toBe('a');
    expect(cards).toMatchObject({ layout: 'cards', cards: [{ icon: 'sparkles' }] });
  });

  it('caps list lengths', () => {
    const deck = normalizeDeck({ slides: [{ id: 'x', layout: 'timeline', title: 't', steps: Array.from({ length: 9 }, (_, i) => ({ label: `${i}`, text: 'x' })) }] });
    expect(deck.slides[0]).toMatchObject({ steps: { length: 5 } });
  });
});

describe('renderer', () => {
  for (const deck of [SAMPLE_DECK_EN, SAMPLE_DECK_AR]) {
    it(`draws every slide of the ${deck.language} deck, and every field path points at real text`, () => {
      deck.slides.forEach((slide, index) => {
        const html = slideHtml(deck, index);
        expect(html).toContain(`l-${slide.layout}`);
        expect(html).toContain(`${String(index + 1).padStart(2, '0')} / ${String(deck.slides.length).padStart(2, '0')}`);
        for (const path of fieldPaths(html)) {
          expect(getField(slide, path), `${slide.layout}: ${path}`).not.toBeNull();
        }
      });
    });
  }

  it('escapes every string, so no markup from a deck reaches the page', () => {
    const evil = '<img src=x onerror=alert(1)>"\'&';
    const deck: Deck = {
      ...SAMPLE_DECK_EN,
      title: evil,
      source: evil,
      labels: { part: evil, vs: evil },
      slides: SAMPLE_DECK_EN.slides.map((slide) => JSON.parse(JSON.stringify(slide).replace(/"(title|text|heading|quote|speaker|kicker|subtitle|label|value|context|file)":"[^"]*"/g, (_m, key: string) => `"${key}":${JSON.stringify(evil)}`))),
    };
    deck.slides.forEach((_, index) => {
      const html = slideHtml(deck, index);
      expect(html).not.toContain('<img');
      expect(html).not.toMatch(/onerror=alert\(1\)>/);
    });
    const code = slideHtml({ ...deck, slides: [{ id: 'c', layout: 'code', title: 't', steps: ['a', 'b'], file: '</pre><script>', code: ['<script>alert(1)</script>'], terminal: ['$ <b>x</b>'] }] }, 0);
    expect(code).not.toContain('<script>');
    expect(code).not.toContain('<b>');
  });

  it('links chips only when asked to', () => {
    const plain = slideHtml(SAMPLE_DECK_EN, 0);
    expect(plain).toContain('<span class="nx-at">');
    // Only the footer's Noetix tag is a link; the timestamp chip is not.
    expect(plain.match(/<a /g)).toHaveLength(1);
    expect(plain).toContain('<a class="brand" href="https://noetixhub.com"');
    expect(slideHtml({ ...SAMPLE_DECK_EN, labels: { ...SAMPLE_DECK_EN.labels, brand: 'My team' } }, 0)).not.toContain('<a ');
    const linked = slideHtml(SAMPLE_DECK_EN, 0, { linkFor: (src) => ('t' in src ? `https://www.youtube.com/watch?v=abc&t=${src.t}s` : null) });
    expect(linked).toContain('href="https://www.youtube.com/watch?v=abc&amp;t=0s"');
  });

  it('isolates Latin words inside Arabic text and keeps them whole', () => {
    const html = isolate('أضف rust-analyzer إلى VS Code الآن', true);
    expect(html).toContain('<bdi><span class="nw">rust-analyzer</span></bdi>');
    expect(html).toContain('<bdi><span class="nw">VS</span> <span class="nw">Code</span></bdi>');
    expect(isolate('Plain English', false)).toBe('Plain English');
    expect(rich('مع *Rust*', true)).toBe('مع <em class="hl"><bdi><span class="nw">Rust</span></bdi></em>');
  });

  it('highlights code without breaking it', () => {
    const line = '    println!("Let\'s <go>"); // done';
    const html = highlightCode(line);
    expect(html).toContain('<span class="t-m">println!</span>');
    expect(html).toContain('<span class="t-s">&quot;Let&#39;s &lt;go&gt;&quot;</span>');
    expect(html).toContain('<span class="t-o">// done</span>');
    expect(html.replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')).toBe(line);
  });

  it('sets the theme, direction and language on the deck root', () => {
    const html = frameHtml(SAMPLE_DECK_AR, 0, 320, { theme: 'notebook' });
    expect(html).toContain('class="nx-deck t-notebook" dir="rtl" lang="ar"');
    expect(html).toContain('transform:scale(0.25)');
    expect(html).toContain('height:180px');
  });

  it('has a stylesheet block for every theme', () => {
    for (const theme of THEMES) expect(SLIDES_CSS).toContain(`.t-${theme}{`);
    expect(SLIDES_CSS).not.toContain('backdrop-filter');
  });
});

describe('editing', () => {
  it('reads and writes fields, including multi-line code', () => {
    const code = SAMPLE_DECK_EN.slides.find((slide) => slide.layout === 'code')!;
    expect(getField(code, 'code')).toBe('fn main() {\n    println!("Let\'s get rusty!");\n}');
    const edited = setField(code, 'code', 'fn main() {}\n\n');
    expect(edited).toMatchObject({ code: ['fn main() {}'] });
    expect(setField(code, 'terminal', '  ')).not.toHaveProperty('terminal');
    expect(code).toMatchObject({ code: { length: 3 } });
    const cards = SAMPLE_DECK_EN.slides.find((slide) => slide.layout === 'cards')!;
    expect(setField(cards, 'cards.1.heading', 'New\nheading')).toMatchObject({ cards: [{}, { heading: 'New heading' }, {}] });
    expect(setField(cards, 'cards.9.heading', 'x')).toBe(cards);
  });

  it('lists every text field of every layout', () => {
    for (const slide of SAMPLE_DECK_EN.slides) {
      for (const { path } of textFields(slide)) {
        if (!/^(code|terminal)\.\d+$/.test(path)) expect(getField(slide, path), path).not.toBeNull();
      }
    }
  });

  it('finds and replaces across the deck in one step, leaving ids, icons and timestamps alone', () => {
    const deck: Deck = { ...SAMPLE_DECK_EN, title: 'russ c and Cargo' };
    const typo = replaceInDeck(deck, 'rustc', 'russ c');
    const found = findInDeck(typo, 'russ c');
    expect(found.count).toBeGreaterThan(4);
    const fixed = replaceInDeck(typo, 'russ c', 'rustc');
    expect(findInDeck(fixed, 'russ c').count).toBe(0);
    expect(fixed.title).toBe('rustc and Cargo');
    expect(fixed.slides.map((slide) => slide.id)).toEqual(deck.slides.map((slide) => slide.id));
    const icons = (d: Deck) => JSON.stringify(d.slides).match(/"icon":"\w+"/g);
    expect(icons(replaceInDeck(deck, 'code', 'x'))).toEqual(icons(deck));
    expect(JSON.stringify(replaceInDeck(deck, '62', 'x'))).toContain('"t":62');
  });

  it('matches whole words in Arabic too', () => {
    // "ملف" stands alone once ("دون ملف تنفيذي"); elsewhere it is part of "الملف" or "ملفًا".
    expect(findInDeck(SAMPLE_DECK_AR, 'ملف', { wholeWord: true }).count).toBe(1);
    expect(findInDeck(SAMPLE_DECK_AR, 'ملف').count).toBeGreaterThan(1);
    expect(findInDeck(SAMPLE_DECK_AR, 'ملفًا', { wholeWord: true }).count).toBeGreaterThan(0);
    expect(findInDeck(SAMPLE_DECK_EN, 'CARGO', { matchCase: true }).count).toBe(0);
    expect(findInDeck(SAMPLE_DECK_EN, 'CARGO').count).toBeGreaterThan(0);
  });
});

describe('style picker preview', () => {
  it('builds a cover from the video title, highlighting the part after a colon', () => {
    const deck = previewDeck({ title: 'Rust Book Chapter 1: Getting Started', channel: "Let's Get Rusty" });
    expect(deck.slides[0]).toMatchObject({ layout: 'cover', title: 'Rust Book Chapter 1: *Getting Started*', kicker: "Let's Get Rusty · YouTube" });
    expect(previewDeck({ title: 'Learn Python fast' }).slides[0]).toMatchObject({ title: 'Learn Python *fast*' });
    expect(previewDeck({ title: 'شرح *Docker*', language: 'ar' }).dir).toBe('rtl');
  });
});

describe('fonts', () => {
  it('loads only what a theme and language need', () => {
    expect(fontKeysFor('swiss', 'en')).toEqual(['inter-latin', 'inter-latin-ext', 'mono-latin', 'mono-latin-ext']);
    expect(fontKeysFor('notebook', 'ar-EG')).toEqual(expect.arrayContaining(['caveat-latin', 'plex-arabic-400', 'ruqaa-arabic-700']));
    expect(fontKeysFor('editorial', 'en')).not.toContain('naskh-arabic');
  });
});

describe('slide PDF writer', () => {
  it('writes 16:9 pages with link areas', () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
    const bytes = writePdf({
      title: 'Getting started with Rust',
      layoutWidth: 1280,
      pages: [
        { jpeg, pixelWidth: 2240, pixelHeight: 1260, links: [{ x: 640, y: 360, width: 128, height: 36, url: 'https://www.youtube.com/watch?v=abc&t=62s' }] },
        { jpeg, pixelWidth: 2240, pixelHeight: 1260, links: [] },
      ],
    });
    const text = new TextDecoder('latin1').decode(bytes);
    expect(text.startsWith('%PDF-1.4')).toBe(true);
    expect(text).toContain('/Count 2');
    expect(text).toContain('/MediaBox [0 0 960 540]');
    expect(text).toContain('/Rect [480 243 576 270]');
    expect(text).toContain('/URI (https://www.youtube.com/watch?v=abc&t=62s)');
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true);
  });
});
