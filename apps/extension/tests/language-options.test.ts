import { describe, expect, it } from 'vitest';
import { nativeLanguageName } from '../features/preferences/utils/detect-language';
import { LANGUAGE_OPTIONS } from '../features/preferences/utils/language-options';

describe('output languages', () => {
  it('lists English, French, Spanish and German before the Arabic options', () => {
    expect(LANGUAGE_OPTIONS.map((option) => option.value)).toEqual(['auto', 'en', 'fr', 'es', 'de', 'ar', 'ar-SA', 'ar-EG', 'pt', 'hi', 'ja', 'ko', 'zh']);
  });

  it('names a detected language in that language', () => {
    expect(nativeLanguageName('en')).toBe('English');
    expect(nativeLanguageName('ar')).toBe('العربية');
    expect(nativeLanguageName('fr')).toBe('Français');
    expect(nativeLanguageName('not a code')).toBeNull();
  });
});
