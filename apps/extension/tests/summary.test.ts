import { describe, expect, it } from 'vitest';
import {
  containsArabic,
  extractDocumentTitle,
  isPureDivider,
  parseSummarySections,
  renderInlineMarkdown,
} from '../entrypoints/sidepanel/SummaryResponse';

describe('SummaryResponse', () => {
  it('detects Arabic text correctly', () => {
    expect(containsArabic('This is English text')).toBe(false);
    expect(containsArabic('هذا ملخص باللغة العربية')).toBe(true);
    expect(containsArabic('Mixed text: مرحبا')).toBe(true);
  });

  it('extracts document title when present at top of markdown', () => {
    const raw = `# Summary of “A Practical Guide to Context Compaction”
---

## Overview
The article explains why long-running AI agent sessions hit context limits.

## When Compaction Happens
- Trigger point`;

    const { title, body } = extractDocumentTitle(raw);
    expect(title).toBe('Summary of “A Practical Guide to Context Compaction”');
    expect(body.startsWith('## Overview')).toBe(true);

    const sections = parseSummarySections(body);
    expect(sections).toHaveLength(2);
    expect(sections[0]?.title).toBe('Overview');
    expect(sections[1]?.title).toBe('When Compaction Happens');
  });

  it('identifies pure markdown dividers (---, ***, ___) correctly', () => {
    expect(isPureDivider('---')).toBe(true);
    expect(isPureDivider('  ---  ')).toBe(true);
    expect(isPureDivider('***')).toBe(true);
    expect(isPureDivider('___')).toBe(true);
    expect(isPureDivider('- item')).toBe(false);
    expect(isPureDivider('Normal text')).toBe(false);
  });

  it('strips redundant divider lines from section boundaries', () => {
    const raw = `## Overview
---
The article explains context compaction.
---

## Key Takeaways
- First point
---`;

    const sections = parseSummarySections(raw);
    expect(sections).toHaveLength(2);
    expect(sections[0]?.lines).toEqual(['The article explains context compaction.']);
    expect(sections[1]?.lines).toEqual(['- First point']);
  });

  it('parses bold line headers as section headers (**Overview**, **Key Takeaways**)', () => {
    const raw = `**Overview**
The passage introduces context compaction.

**Key Takeaways**
- Claude fable 5.2 supports up to **1 million tokens** in a single request.
- Exceeding this limit triggers errors.`;

    const sections = parseSummarySections(raw);
    expect(sections).toHaveLength(2);
    expect(sections[0]?.title).toBe('Overview');
    expect(sections[0]?.lines.some((l) => l.includes('context compaction'))).toBe(true);
    expect(sections[1]?.title).toBe('Key Takeaways');
    expect(sections[1]?.lines).toHaveLength(2);
  });

  it('parses markdown style headers (## Overview, ### Key Takeaways)', () => {
    const raw = `## Overview
This is the overview paragraph.

### Key Takeaways
- First point
- Second point

## Chapters
| Timestamp | Chapter | What is covered |
| --- | --- | --- |
| 00:00 | Intro | Start |`;

    const sections = parseSummarySections(raw);
    expect(sections).toHaveLength(3);
    expect(sections[0]?.title).toBe('Overview');
    expect(sections[1]?.title).toBe('Key Takeaways');
    expect(sections[2]?.title).toBe('Chapters');
  });

  it('handles text without explicit headers gracefully', () => {
    const raw = `A standalone summary paragraph without headers.
Another line of summary.`;

    const sections = parseSummarySections(raw);
    expect(sections).toHaveLength(1);
    expect(sections[0]?.title).toBe('Overview');
    expect(sections[0]?.lines).toHaveLength(2);
  });

  it('renders bracketed and bare timestamps as interactive badges when onTimestamp is provided', () => {
    let clickedSeconds: number | null = null;
    const onTimestamp = (s: number) => { clickedSeconds = s; };

    const nodes = renderInlineMarkdown('See [01:27] or bare 02:45 for details', 'test', onTimestamp);
    expect(nodes).toBeDefined();

    // Check that elements with summary-timestamp-badge were created
    const badgeElements = (nodes as any[]).filter(
      (node) => node && typeof node === 'object' && node.props?.className?.includes('summary-timestamp-badge')
    );
    expect(badgeElements.length).toBe(2);
    expect(badgeElements[0].props.children).toBe('01:27');
    expect(badgeElements[1].props.children).toBe('02:45');

    // Simulate click on the first badge
    badgeElements[0].props.onClick();
    expect(clickedSeconds).toBe(87);

    // Simulate click on the second badge
    badgeElements[1].props.onClick();
    expect(clickedSeconds).toBe(165);
  });

  it('renders static badges when onTimestamp is not provided', () => {
    const nodes = renderInlineMarkdown('[00:30]', 'test');
    const badgeElements = (nodes as any[]).filter(
      (node) => node && typeof node === 'object' && node.props?.className?.includes('summary-timestamp-badge')
    );
    expect(badgeElements.length).toBe(1);
    expect(badgeElements[0].type).toBe('span');
    expect(badgeElements[0].props.className).toContain('static');
  });
});
