import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ChatAssistantMarkdown } from '../features/chat/components/ChatMessage';

const render = (text: string, onTimestamp?: (seconds: number) => void) =>
  renderToStaticMarkup(<ChatAssistantMarkdown text={text} onTimestamp={onTimestamp} />);

describe('chat answers render the Markdown the model writes', () => {
  it('renders headings, bold, italics and inline code', () => {
    const html = render('## Key points\n\nThe **main idea** is *simple*: call `fetch()`.');
    expect(html).toContain('<h4 class="chat-heading" dir="auto">Key points</h4>');
    expect(html).toContain('<strong class="chat-strong">main idea</strong>');
    expect(html).toContain('<em class="chat-em">simple</em>');
    expect(html).toContain('<code class="chat-code">fetch()</code>');
    expect(html).not.toContain('**');
    expect(html).not.toContain('##');
  });

  it('keeps one numbered list when the model puts blank lines between items', () => {
    const html = render('1. First step\n\n2. Second step\n\n3. Third step');
    expect(html.match(/<ol/g)).toHaveLength(1);
    expect(html.match(/<li/g)).toHaveLength(3);
  });

  it('keeps the model\'s numbering when a list continues after a paragraph', () => {
    const html = render('1. One\n2. Two\n\nSome text.\n\n3. Three');
    expect(html).toContain('<ol class="chat-list ordered" start="3">');
  });

  it('nests sub-bullets instead of flattening them', () => {
    const html = render('- Parent\n  - Child one\n  - Child two\n- Sibling');
    expect(html).toMatch(/<li class="chat-list-item" dir="auto">Parent\s*<ul class="chat-list bullet">/);
    expect(html.match(/<ul/g)).toHaveLength(2);
  });

  it('treats "•" lines as a bullet list', () => {
    const html = render('• alpha\n• beta');
    expect(html.match(/<li/g)).toHaveLength(2);
    expect(html).not.toContain('•');
  });

  it('renders GitHub tables inside a scrollable wrapper, with <br> as a line break', () => {
    const html = render('| Plan | Price |\n|---|---:|\n| **Pro** | $9<br>per month |\n| Max | $19 |');
    expect(html).toContain('<div class="chat-table-wrap"><table class="chat-table">');
    expect(html).toContain('<th dir="auto">Plan</th>');
    expect(html).toContain('<strong class="chat-strong">Pro</strong>');
    expect(html).toContain('$9<br/>per month');
    expect(html).not.toContain('|');
    expect(html).not.toContain('&lt;br');
  });

  it('renders fenced code as a block and leaves Markdown inside it alone', () => {
    const html = render('```python\nprint("**not bold**")\n# not a heading\n```');
    expect(html).toContain('<pre class="chat-pre" dir="ltr"><code class="chat-code language-python">');
    expect(html).toContain('print(&quot;**not bold**&quot;)\n# not a heading');
    expect(html).not.toContain('<strong');
    expect(html).not.toContain('<h4');
  });

  it('opens links in a new tab and drops unsafe URLs', () => {
    const html = render('[Docs](https://example.com/a) and [bad](javascript:alert(1))');
    expect(html).toContain('<a class="chat-link" href="https://example.com/a" target="_blank" rel="noopener noreferrer">Docs</a>');
    expect(html).not.toContain('javascript:');
  });

  it('never renders raw HTML or images', () => {
    const html = render('<script>alert(1)</script>\n\n<img src="https://tracker.example/x.png">\n\n![pixel](https://tracker.example/y.png)');
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('tracker.example');
  });

  it('renders horizontal rules and blockquotes', () => {
    const html = render('Before\n\n---\n\n> A quoted line\n> continues here');
    expect(html).toContain('<hr class="chat-rule"/>');
    expect(html).toMatch(/<blockquote class="chat-blockquote">\s*<p class="chat-paragraph" dir="auto">A quoted line\ncontinues here<\/p>/);
  });

  it('turns video timestamps into play buttons, also inside bold, lists and tables', () => {
    const html = render('- **Intro** 【1:05】\n- Pricing [12:34]\n\n| When | What |\n|---|---|\n| 【1:02:03】 | Demo |', () => undefined);
    expect(html).toContain('title="Play from 1:05"');
    expect(html).toContain('title="Play from 12:34"');
    expect(html).toContain('title="Play from 1:02:03"');
    expect(html).not.toContain('【');
  });

  it('shows timestamps as plain chips when there is no player', () => {
    const html = render('At 【2:10】 the speaker explains it.');
    expect(html).toContain('<span class="chat-timestamp-static" dir="ltr">2:10</span>');
    expect(html).not.toContain('<button');
  });

  it('turns PDF page references into citations', () => {
    const html = render('The method is described on (p. 12) and (pp. 14–16).');
    expect(html).toContain('<span class="page-citation static" dir="ltr">p. 12</span>');
    expect(html).toContain('<span class="page-citation static" dir="ltr">pp. 14–16</span>');
    expect(html).not.toContain('(p. 12)');
  });

  it('lays out Arabic answers right to left', () => {
    const html = render('## الخلاصة\n\n- **النقطة الأولى**: شرح مختصر【0:45】', () => undefined);
    expect(html).toContain('class="chat-assistant-content is-rtl" dir="rtl" lang="ar"');
    expect(html).toContain('<strong class="chat-strong">النقطة الأولى</strong>');
    expect(html).toContain('title="Play from 0:45"');
  });

  it('copes with a half-streamed answer without leaking broken markup', () => {
    const html = render('## Summary\n\n- First **bold');
    expect(html).toContain('<h4 class="chat-heading" dir="auto">Summary</h4>');
    expect(html).toContain('<li class="chat-list-item" dir="auto">First **bold</li>');
  });

  it('normalises Windows line endings', () => {
    const html = render('# Title\r\n\r\n- a\r\n- b');
    expect(html).toContain('<h4 class="chat-heading" dir="auto">Title</h4>');
    expect(html.match(/<li/g)).toHaveLength(2);
  });
});
