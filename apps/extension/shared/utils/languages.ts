import { t } from '../i18n';
import type { OutputLanguage } from '../api/api';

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
