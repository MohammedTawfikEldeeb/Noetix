import { describe, expect, it } from 'vitest';
import { localizeHeading } from '../features/summaries/utils/summary-parser';
import { askAnythingLabel, isRtlLabel } from '../features/chat/utils/ask-anything';
import { LANGUAGE_OPTIONS } from '../features/preferences/utils/language-options';

describe('the invitation under a summary', () => {
  it('has its own wording for every language settings offer', () => {
    const english = askAnythingLabel('en', '');
    for (const { value } of LANGUAGE_OPTIONS.filter((option) => option.value !== 'auto' && option.value !== 'en')) {
      expect(askAnythingLabel(value, ''), value).not.toBe(english);
    }
  });

  it('follows the content when the language is automatic', () => {
    expect(askAnythingLabel('auto', 'ملخص الصفحة')).toBe('في حاجة لسه مش واضحة؟ اسألني');
    expect(askAnythingLabel('auto', 'Page summary')).toBe('Something still unclear? Ask me');
  });

  it('lets the chosen language win over the content', () => {
    expect(askAnythingLabel('en', 'ملخص')).toBe('Something still unclear? Ask me');
    expect(isRtlLabel(askAnythingLabel('ar-SA', 'Summary'))).toBe(true);
  });
});

describe('summary headings', () => {
  it('shows a heading left in English as Arabic only in an Arabic summary', () => {
    expect(localizeHeading('Overview', true)).toBe('نظرة عامة');
    expect(localizeHeading('Key points:', true)).toBe('أهم النقاط');
    expect(localizeHeading('Overview', false)).toBe('Overview');
    expect(localizeHeading('آلية الضغط', true)).toBe('آلية الضغط');
  });
});
