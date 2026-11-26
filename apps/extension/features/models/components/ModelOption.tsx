import { Lock, Sparkles } from 'lucide-react';
import type { ModelOption } from '../utils/model-options';
import { ModelSpeed } from './ModelSpeed';

/** Name, premium badge, description and provider facts of one model, shared by every picker. */
export function ModelOptionContent({ option }: { option: ModelOption }) {
  return (
    <>
      <span className="model-option-title">
        <span className="lang-select-label" dir="auto">{option.label}</span>
        {option.premium && <span className="model-badge"><Sparkles size={9} aria-hidden="true" />Premium</span>}
        {option.speed && <ModelSpeed speed={option.speed} />}
      </span>
      {option.description && <span className="lang-select-hint" dir="auto">{option.description}</span>}
      {option.meta && <span className="lang-select-hint model-option-meta">{option.meta}</span>}
    </>
  );
}

/** "Pro" with a lock: which plan unlocks the model. */
export function ModelLockBadge({ option }: { option: ModelOption }) {
  return (
    <span className="model-lock" title={option.requiredPlan ? `Included in ${option.requiredPlan}` : 'Not included in your plan'}>
      <Lock size={11} aria-hidden="true" />
      {option.requiredPlan ?? 'Upgrade'}
    </span>
  );
}
