import type { OutputLanguage } from '../types/preferences.types';

export type LanguageOption = {
  value: OutputLanguage;
  /** Name in the language itself. */
  label: string;
  /** Short English description shown beside the label. */
  hint: string;
};

/** Output languages offered in settings, in display order. Must match the backend's accepted codes. */
export const LANGUAGE_OPTIONS: readonly LanguageOption[] = [
  { value: 'auto', label: 'Match the video', hint: 'Use the video’s own language' },
  { value: 'en', label: 'English', hint: 'English' },
  { value: 'fr', label: 'Français', hint: 'French' },
  { value: 'es', label: 'Español', hint: 'Spanish' },
  { value: 'de', label: 'Deutsch', hint: 'German' },
  { value: 'ar', label: 'العربية', hint: 'Arabic · Modern Standard' },
  { value: 'ar-SA', label: 'العربية السعودية', hint: 'Arabic · Saudi' },
  { value: 'ar-EG', label: 'العربية المصرية', hint: 'Arabic · Egyptian' },
  { value: 'pt', label: 'Português', hint: 'Portuguese' },
  { value: 'hi', label: 'हिन्दी', hint: 'Hindi' },
  { value: 'ja', label: '日本語', hint: 'Japanese' },
  { value: 'ko', label: '한국어', hint: 'Korean' },
  { value: 'zh', label: '中文', hint: 'Chinese' },
];

export function languageOption(value: string): LanguageOption {
  return LANGUAGE_OPTIONS.find((option) => option.value === value) ?? LANGUAGE_OPTIONS[0]!;
}
