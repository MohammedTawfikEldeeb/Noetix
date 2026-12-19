import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Markdown, mathToDollars } from '../shared/ui/Markdown';

const render = (text: string, onSeek?: (seconds: number) => void, onJumpPage?: (page: number) => void) =>
  renderToStaticMarkup(<Markdown text={text} onSeek={onSeek} onJumpPage={onJumpPage} />);

describe('Markdown (web app port)', () => {
  it('renders headings, bold, italics, inline code, tables, and safe links', () => {
    const html = render('## Key points\n\nThe **main idea** is *simple*: `fetch()`.\n\n| Plan | Price |\n|---|---|\n| Pro | $9 |\n\n[Docs](https://example.com) and [bad](javascript:alert(1))');
    expect(html).toContain('<h2 dir="auto">Key points</h2>');
    expect(html).toContain('<strong>main idea</strong>');
    expect(html).toContain('<em>simple</em>');
    expect(html).toContain('<code>fetch()</code>');
    expect(html).toContain('<div class="tbl"><table>');
    expect(html).toContain('href="https://example.com"');
    expect(html).not.toContain('javascript:');
  });

  it('lets each block find its own direction, so Arabic reads right to left', () => {
    const html = render('1. أهم النقاط في **Codex**\n2. English line');
    expect(html).toContain('<div class="md" dir="auto">');
    expect(html).toContain('<ol dir="auto">');
    expect(html).toContain('<li dir="auto">');
  });

  it('converts LaTeX delimiters without treating single $ currency as math', () => {
    const converted = mathToDollars('Price is $5 and formula is \\(x^2 + y^2\\) and\n\\[\na = b\n\\]');
    expect(converted).toContain('$5');
    expect(converted).toContain('$$x^2 + y^2$$');
    expect(converted).toContain('$$\na = b\n$$');
  });

  it('turns video timestamps into clickable buttons when onSeek is passed', () => {
    const html = render('- Intro [1:05] and demo 12:34', () => undefined);
    expect(html).toContain('<button type="button" class="ts">1:05</button>');
    expect(html).toContain('<button type="button" class="ts">12:34</button>');
  });

  it('turns PDF page citations into clickable buttons when onJumpPage is passed', () => {
    const html = render('See (p. 12) and (pp. 14-16).', undefined, () => undefined);
    expect(html).toContain('<button type="button" class="ts" dir="ltr">p. 12</button>');
    expect(html).toContain('<button type="button" class="ts" dir="ltr">pp. 14-16</button>');
  });
});
