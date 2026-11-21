import { useMemo } from 'react';
import { Check } from 'lucide-react';
import { Select } from '../../../shared/components/Select';
import type { ModelCatalog } from '../types/models.types';
import { buildModelOptions, selectedOptionValue, type ModelOption } from '../utils/model-options';
import { ModelLockBadge, ModelOptionContent } from './ModelOption';

/**
 * AI model picker grouped by provider. Models above the user's plan stay listed
 * but locked, so it is clear what upgrading unlocks; the backend still enforces
 * the plan on every request.
 */
export function ModelSelect({ catalog, value, disabled, onChange, onLockedChoose }: {
  catalog: ModelCatalog;
  /** The saved preference: "auto" or a model id. */
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
  onLockedChoose: (option: ModelOption) => void;
}) {
  const options = useMemo(() => buildModelOptions(catalog), [catalog]);
  return (
    <Select
      className="model-select"
      ariaLabel="AI model"
      options={options}
      value={selectedOptionValue(catalog, value)}
      disabled={disabled}
      onChange={onChange}
      isLocked={(option) => Boolean(option.locked)}
      onLockedChoose={onLockedChoose}
      renderValue={(option) => (
        <>
          <span className="lang-select-label" dir="auto">{option.label}</span>
          {option.meta ? <span className="lang-select-hint">{option.meta}</span>
            : option.value === 'auto' && <span className="lang-select-hint">Recommended</span>}
        </>
      )}
      renderOption={(option) => <ModelOptionContent option={option} />}
      renderAccessory={(option, selected) =>
        option.locked ? <ModelLockBadge option={option} /> : selected ? <Check size={14} aria-hidden="true" /> : null
      }
    />
  );
}
