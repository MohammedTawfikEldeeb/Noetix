import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MarkdownView } from './markdown';
import { buildUpgradeCopy, isBillingError, parseStreamError, parseWebApiError } from '../billing/billing-errors';

const render = (text: string, videoId?: string, onPageJump?: (page: number) => void) =>
  renderToStaticMarkup(<MarkdownView text={text} youtubeVideoId={videoId} onPageJump={onPageJump} />);

describe('library chat and summaries render model Markdown', () => {
  it('renders headings, emphasis and code without leftover markers', () => {
    const html = render('## Key points\n\nThe **main idea** is *simple*: `fetch()`.');
    expect(html).toContain('<h3 dir="auto">Key points</h3>');
    expect(html).toContain('<strong>main idea</strong>');
    expect(html).toContain('<code>fetch()</code>');
    expect(html).not.toMatch(/\*\*|##/);
  });

  it('keeps one numbered list across blank lines and nests sub-bullets', () => {
    const html = render('1. One\n\n2. Two\n   - detail\n\n3. Three');
    expect(html.match(/<ol/g)).toHaveLength(1);
    expect(html.match(/<ul/g)).toHaveLength(1);
  });

  it('renders tables with <br> breaks and code fences verbatim', () => {
    const html = render('| A | B |\n|---|---|\n| x<br>y | **z** |\n\n```js\nconst a = "**b**";\n```');
    expect(html).toContain('<div class="lib-table-wrap"><table class="lib-table">');
    expect(html).toContain('x<br/>y');
    expect(html).toContain('<pre class="lib-code-block" dir="ltr"><code class="language-js">const a = &quot;**b**&quot;;\n</code></pre>');
  });

  it('links timestamps to the video and page citations to the reader', () => {
    const html = render('See 【1:05】 and (p. 3).', 'dQw4w9WgXcQ', () => undefined);
    expect(html).toContain('href="https://www.youtube.com/watch?v=dQw4w9WgXcQ&amp;t=65s"');
    expect(html).toContain('<button type="button" class="lib-page-pill is-clickable">(p. 3)</button>');
  });

  it('drops raw HTML, images and javascript: links', () => {
    const html = render('<script>x()</script>\n\n![t](https://tracker.example/p.png)\n\n[bad](javascript:alert(1)) [ok](https://noetix.app)');
    expect(html).not.toMatch(/<script|<img|tracker\.example|javascript:/);
    expect(html).toContain('href="https://noetix.app" target="_blank" rel="noopener noreferrer"');
  });
});

describe('a used-up allowance becomes an upgrade prompt, not an error', () => {
  const refusal = {
    type: 'error', code: 'plan_limit_reached', message: 'You have used your 20 chat messages a month. Upgrade to Pro for more.',
    limit: 20, used: 20, period: 'month', limit_label: 'chat messages', required_plan: 'pro', required_plan_name: 'Pro',
    plan_id: 'free', plan_name: 'Free', resets_at: '2026-12-01T00:00:00+00:00', amount: 1,
  };

  it('reads a mid-stream refusal as a billing error with its allowance', () => {
    const error = parseStreamError(refusal, 'Could not send message');
    expect(isBillingError(error)).toBe(true);
    expect(error.quota).toMatchObject({ limit: 20, used: 20, period: 'month', label: 'chat messages', planName: 'Pro', shortfall: false });
    const copy = buildUpgradeCopy(error);
    expect(copy.title).toBe('You’ve reached your limit');
    expect(copy.detail).toBe('You’ve used all 20 chat messages. Upgrade to Pro for more. Your limit resets on Dec 1.');
    expect(copy.actions[0]).toEqual({ label: 'Upgrade to Pro', href: '/pricing?plan=pro', primary: true });
    expect(copy.usage).toEqual({ label: 'chat messages', used: 20, limit: 20, periodText: 'a month' });
  });

  it('offers a paid user both the upgrade and a renewal for a monthly limit', () => {
    const error = parseStreamError({ ...refusal, plan_id: 'pro', plan_name: 'Pro', required_plan: 'max', required_plan_name: 'Max' }, 'x');
    const copy = buildUpgradeCopy(error);
    expect(copy.actions.map((action) => action.label)).toEqual(['Upgrade to Max', 'Renew Pro']);
    expect(copy.note).toContain('new billing period');
  });

  it('explains a premium credit shortfall with the backend wording', async () => {
    const message = 'This needs 12 premium credits and you have 5 left. Upgrade to Max for more.';
    const error = await parseWebApiError(new Response(JSON.stringify({
      error: { code: 'plan_limit_reached', message, limit: 100, used: 95, amount: 12, limit_label: 'premium credits', period: 'month', required_plan: 'max', required_plan_name: 'Max' },
    }), { status: 402 }), 'Failed');
    expect(error.status).toBe(402);
    const copy = buildUpgradeCopy(error);
    expect(copy.title).toBe('Not enough credits for this');
    expect(copy.detail).toBe(message);
  });

  it('leaves ordinary failures as plain errors', () => {
    const error = parseStreamError({ type: 'error', code: 'STREAM_FAILED', message: 'Something went wrong on our side. Please try again.' }, 'x');
    expect(isBillingError(error)).toBe(false);
    expect(error.message).toBe('Something went wrong on our side. Please try again.');
  });
});
