import { t } from '../i18n';
import type { OutputLanguage } from './api';

/** The languages Noetix writes in (the backend's output-language codes). */
export const LANGUAGES: { id: OutputLanguage; label: string }[] = [
  { id: 'auto', label: t('Same as the source') },
  { id: 'en', label: 'English' },
  { id: 'ar', label: 'العربية' },
  { id: 'ar-EG', label: 'العربية (مصري)' },
  { id: 'ar-SA', label: 'العربية (سعودي)' },
  { id: 'es', label: 'Español' },
  { id: 'fr', label: 'Français' },
  { id: 'de', label: 'Deutsch' },
  { id: 'pt', label: 'Português' },
  { id: 'hi', label: 'हिन्दी' },
  { id: 'ja', label: '日本語' },
  { id: 'ko', label: '한국어' },
  { id: 'zh', label: '中文' },
];

/** What the whiteboard tutor teaches in. It speaks dialects, so there is no plain Arabic; Egyptian is
 * offered when the server has an Egyptian voice. */
export const boardLanguages = (egyptian: boolean) => LANGUAGES.filter((l) => l.id !== 'ar' && (egyptian || l.id !== 'ar-EG'));

export const boardLanguage = (id: OutputLanguage, egyptian: boolean): OutputLanguage =>
  id === 'ar' || (id === 'ar-EG' && !egyptian) ? 'ar-SA' : id;
