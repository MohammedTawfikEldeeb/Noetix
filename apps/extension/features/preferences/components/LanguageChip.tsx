import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Check, ChevronUp, Languages } from 'lucide-react';
import { errorMessage } from '../../../shared/utils/guards';
import { updatePreferences } from '../services/preferences.service';
import type { OutputLanguage } from '../types/preferences.types';
import { useDetectedLanguageName } from '../utils/detect-language';
import { LANGUAGE_OPTIONS, languageOption } from '../utils/language-options';

export type LanguageSource = 'video' | 'page' | 'pdf';

const AUTO_LABEL: Record<LanguageSource, { label: string; hint: string }> = {
  video: { label: 'Match the video', hint: 'Use the video’s own language' },
  page: { label: 'Match the page', hint: 'Use the page’s own language' },
  pdf: { label: 'Match the document', hint: 'Use the document’s own language' },
};

/**
 * The output language, beside the model in the bar above the panel footer. It is the
 * same saved preference as in Settings: choosing here stores it on the backend, and
 * every panel picks it up through `subscribeToPreferences`.
 */
export function LanguageChip({ apiBase, userId, value, source, sample, onChange }: {
  apiBase: string;
  userId: string;
  /** The saved output language, as the panel knows it. */
  value: string;
  source: LanguageSource;
  /** Text of the source (transcript, page, document) to tell which language "Auto" writes in. */
  sample?: string;
  /** After the backend has stored a new language. */
  onChange?: (language: OutputLanguage) => void;
}) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState<OutputLanguage | null>(null);
  const [error, setError] = useState('');
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const current = languageOption(saving ?? value);
  const auto = AUTO_LABEL[source];
  const detected = useDetectedLanguageName(sample, current.value === 'auto' || open);

  useEffect(() => {
    if (!open) return undefined;
    setError('');
    listRef.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
    const onPointerDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [open]);

  async function choose(language: OutputLanguage) {
    if (language === value) { setOpen(false); return; }
    setSaving(language);
    setError('');
    try {
      await updatePreferences(apiBase, userId, { language });
      onChange?.(language);
      setOpen(false);
    } catch (cause) {
      setError(errorMessage(cause, 'Could not change the language.'));
    } finally {
      setSaving(null);
    }
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') { setOpen(false); rootRef.current?.querySelector<HTMLElement>('.language-chip')?.focus(); return; }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const items = [...(listRef.current?.querySelectorAll<HTMLElement>('[role="radio"]') ?? [])];
    const index = items.indexOf(document.activeElement as HTMLElement);
    event.preventDefault();
    items[Math.max(0, Math.min(items.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)))]?.focus();
  };

  const chipLabel = current.value === 'auto' ? 'Auto' : current.label;
  return (
    <div className="language-picker" ref={rootRef} onKeyDown={onKeyDown}>
      <button
        type="button"
        className={`model-chip language-chip${open ? ' is-open' : ''}`}
        aria-haspopup="true"
        aria-expanded={open}
        aria-label={`Output language: ${current.value === 'auto' ? `${auto.label}${detected ? ` (${detected})` : ''}` : current.hint}. Change language`}
        title="Language Noetix writes in"
        onClick={() => setOpen((shown) => !shown)}
      >
        <Languages size={12} aria-hidden="true" />
        <span className="model-chip-name">{chipLabel}</span>
        {current.value === 'auto' && detected && <span className="language-chip-detected" dir="auto">{detected}</span>}
        {saving ? <span className="button-spinner" aria-hidden="true" /> : <ChevronUp size={12} className="model-chip-chevron" aria-hidden="true" />}
      </button>

      {open && (
        <div className="model-pop language-pop" role="dialog" aria-label="Choose output language">
          <div className="model-pop-head">
            <strong>Output language</strong>
          </div>
          <p className="language-pop-intro">Summaries, chat answers and notes are written in this language.</p>
          <div className="model-pop-list" role="radiogroup" aria-label="Output language" ref={listRef}>
            {LANGUAGE_OPTIONS.map((option) => {
              const checked = option.value === current.value;
              const label = option.value === 'auto' ? auto.label : option.label;
              const hint = option.value === 'auto' ? (detected ? `${auto.hint}: ${detected}` : auto.hint) : option.hint;
              return (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={checked}
                  disabled={saving !== null}
                  className={`model-pop-option${checked ? ' is-selected' : ''}`}
                  onClick={() => void choose(option.value)}
                >
                  <span className="model-pop-text">
                    <span className="model-row-title"><span className="model-row-name" dir="auto">{label}</span></span>
                    {label !== hint && <span className="model-row-sub">{hint}</span>}
                  </span>
                  {saving === option.value ? <span className="button-spinner" aria-hidden="true" /> : checked && <Check size={14} aria-hidden="true" />}
                </button>
              );
            })}
          </div>
          {error && <p className="settings-notice error model-pop-notice" role="alert">{error}</p>}
        </div>
      )}
    </div>
  );
}
