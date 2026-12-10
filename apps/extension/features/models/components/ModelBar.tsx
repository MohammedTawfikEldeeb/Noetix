import { LanguageChip, type LanguageSource } from '../../preferences/components/LanguageChip';
import type { OutputLanguage } from '../../preferences/types/preferences.types';
import { ModelChip } from './ModelChip';

/**
 * The bar above the panel footer: which AI model answers, and in which language.
 * Both open a list above the bar for switching on the spot.
 */
export function ModelBar({ apiBase, userId, language, languageSource, languageSample, onLanguageChange }: {
  apiBase: string;
  userId?: string;
  language: string;
  languageSource: LanguageSource;
  /** Text of the source, to show which language "Auto" writes in. */
  languageSample?: string;
  onLanguageChange?: (language: OutputLanguage) => void;
}) {
  if (!userId) return null;
  return (
    <div className="model-bar">
      <ModelChip apiBase={apiBase} userId={userId} />
      <LanguageChip apiBase={apiBase} userId={userId} value={language} source={languageSource} sample={languageSample} onChange={onLanguageChange} />
    </div>
  );
}
