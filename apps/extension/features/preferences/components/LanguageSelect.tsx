import { Select } from '../../../shared/components/Select';
import { LANGUAGE_OPTIONS, languageOption } from '../utils/language-options';

/** Output-language dropdown: the shared Select over the supported languages. */
export function LanguageSelect({ value, disabled, onChange }: {
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  const selected = languageOption(value);
  return (
    <Select
      options={LANGUAGE_OPTIONS}
      value={selected.value}
      disabled={disabled}
      onChange={onChange}
      renderValue={(option) => (
        <>
          <span className="lang-select-label" dir="auto">{option.label}</span>
          {option.value !== 'auto' && option.label !== option.hint && <span className="lang-select-hint">{option.hint}</span>}
        </>
      )}
      renderOption={(option) => (
        <>
          <span className="lang-select-label" dir="auto">{option.label}</span>
          {option.label !== option.hint && <span className="lang-select-hint">{option.hint}</span>}
        </>
      )}
    />
  );
}
