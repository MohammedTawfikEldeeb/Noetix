import { useEffect, useState } from 'react';
import { CostNote } from '../../features/credits/components/Credits';
import { t } from '../i18n';
import { IconCheck, IconSummary } from '../ui/icons';

export interface SummaryStyle<T extends string> {
  id: T;
  label: string;
  hint: string;
}

/**
 * Before the first summary: pick a style, then press Summarize. Choosing a style alone never
 * spends credits.
 */
export function SummaryStart<T extends string>({
  title,
  text,
  styles,
  initial,
  chars,
  onStart,
}: {
  title: string;
  text: string;
  styles: SummaryStyle<T>[];
  initial: T;
  chars?: number;
  onStart: (style: T) => void;
}) {
  const [style, setStyle] = useState<T>(initial);
  useEffect(() => setStyle(initial), [initial]);
  return (
    <div className="empty sum-start">
      <span className="study-icon">
        <IconSummary size={26} />
      </span>
      <h3>{title}</h3>
      <p>{text}</p>
      <div className="sum-styles" role="radiogroup" aria-label={t('Summary style')}>
        {styles.map((s) => (
          <button
            key={s.id}
            type="button"
            role="radio"
            aria-checked={style === s.id}
            className={`sum-style${style === s.id ? ' on' : ''}`}
            onClick={() => setStyle(s.id)}
          >
            <span className="sum-dot">{style === s.id && <IconCheck size={11} />}</span>
            <span className="sum-text">
              <b>{s.label}</b>
              <small>{s.hint}</small>
            </span>
          </button>
        ))}
      </div>
      <button type="button" className="btn primary sum-go" onClick={() => onStart(style)}>
        <IconSummary size={16} />
        {t('Summarize')}
      </button>
      <CostNote action="summary" chars={chars} />
    </div>
  );
}
