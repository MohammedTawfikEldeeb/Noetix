import { describe, expect, it } from 'vitest';
import { containsArabic, parseSummarySections } from '../entrypoints/sidepanel/SummaryResponse';

describe('SummaryResponse', () => {
  it('detects Arabic text correctly', () => {
    expect(containsArabic('This is English text')).toBe(false);
    expect(containsArabic('هذا ملخص باللغة العربية')).toBe(true);
    expect(containsArabic('Mixed text: مرحبا')).toBe(true);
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
});
