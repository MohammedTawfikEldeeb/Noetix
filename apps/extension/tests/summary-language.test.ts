import { describe, expect, it } from 'vitest';
import { buildCachedSummary, selectShowableSummary, summaryArtifactKey } from '../features/summaries/cache/summary-cache';
import { languageNotice } from '../features/summaries/utils/summary-language';

const cached = (language: string, text: string, savedAt: number, summaryType = 'detailed') => {
  const summary = buildCachedSummary({ summaryType, language, sourceVersion: 'v1', text }, savedAt);
  return [summaryArtifactKey(summary), summary] as const;
};

describe('summaries after switching output language', () => {
  const artifacts = { summaries: Object.fromEntries([cached('ar', 'ملخص', 2), cached('fr', 'Résumé', 1), cached('en', 'Quick', 9, 'quick')]) };

  it('keeps showing the newest saved summary when there is none in the new language', () => {
    expect(selectShowableSummary(artifacts, { summaryType: 'detailed', language: 'en', sourceVersion: 'v1' })).toEqual({ text: 'ملخص', language: 'ar' });
  });

  it('prefers the current language when it exists', () => {
    expect(selectShowableSummary(artifacts, { summaryType: 'detailed', language: 'fr', sourceVersion: null })).toEqual({ text: 'Résumé', language: 'fr' });
  });

  it('still respects the summary type and source version', () => {
    expect(selectShowableSummary(artifacts, { summaryType: 'transcript', language: 'ar', sourceVersion: null })).toBeNull();
    expect(selectShowableSummary(artifacts, { summaryType: 'detailed', language: 'en', sourceVersion: 'changed' })).toBeNull();
  });

  it('says which language the shown summary is in, and offers the current one', () => {
    expect(languageNotice('ar', 'ar')).toBeNull();
    expect(languageNotice('ar', 'en')).toEqual({ message: 'This saved summary is in Arabic · Modern Standard.', action: 'Summarize in English' });
    expect(languageNotice('auto', 'en')?.message).toContain('source’s own language');
    expect(languageNotice('en', 'auto')?.action).toBe('Summarize in the original language');
  });
});
