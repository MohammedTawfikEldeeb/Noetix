import { WandSparkles } from 'lucide-react';
import { languageNotice } from '../utils/summary-language';

/**
 * Shown above a saved summary written in another output language: it stays readable, and a
 * new one in the current language is one click away.
 */
export function SummaryLanguageNotice({ summaryLanguage, language, onSummarize }: {
  summaryLanguage: string;
  language: string;
  onSummarize: () => void;
}) {
  const notice = languageNotice(summaryLanguage, language);
  if (!notice) return null;
  return (
    <div className="summary-language-notice" role="status">
      <span>{notice.message}</span>
      <button type="button" onClick={onSummarize}><WandSparkles size={12} />{notice.action}</button>
    </div>
  );
}
