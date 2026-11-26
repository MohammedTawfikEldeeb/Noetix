import { languageOption } from '../../preferences/utils/language-options';

/** The English name of an output language code ('ar-EG' → "Arabic · Egyptian"). */
const languageName = (code: string) => languageOption(code).hint;

/**
 * What to tell the user when the shown summary was written for another output language, or
 * null when it matches. 'auto' means "the source's own language".
 */
export function languageNotice(summaryLanguage: string, language: string): { message: string; action: string } | null {
  if (summaryLanguage === language) return null;
  return {
    message: summaryLanguage === 'auto'
      ? 'This saved summary is in the source’s own language.'
      : `This saved summary is in ${languageName(summaryLanguage)}.`,
    action: language === 'auto' ? 'Summarize in the original language' : `Summarize in ${languageName(language)}`,
  };
}
