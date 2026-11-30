import { useEffect, useMemo, useRef, useState } from 'react';
import { Brain, Check, ChevronDown, Lock, Sparkles, Zap } from 'lucide-react';
// The same list logic as the extension's picker, so both group, order and word models alike.
import {
  buildModelOptions,
  normalizeEntitlements,
  normalizeModelCatalog,
  quotaForModel,
  quotaHealth,
  quotaShortText,
  selectedOptionValue,
  type ModelOption,
} from '../../../extension/features/models/utils/model-options';
import type { Entitlements, ModelCatalog } from '../../../extension/features/models/types/models.types';
import { getModelData } from './library.api';
import { readModelChoice, writeModelChoice } from './model-choice';

function Speed({ speed }: { speed: 'fast' | 'thinking' }) {
  const Icon = speed === 'fast' ? Zap : Brain;
  return (
    <span className={`lib-model-speed is-${speed}`} title={speed === 'fast' ? 'Starts answering right away' : 'Thinks before answering, so the first words take longer'}>
      <Icon size={9} aria-hidden="true" />{speed === 'fast' ? 'Fast' : 'Thinking'}
    </span>
  );
}

/**
 * Which AI model the library uses. `quotaKey` is the allowance this tab's action spends on a
 * basic model; `busy` going back to false re-reads what is left.
 */
export function ModelPicker({ token, quotaKey, busy }: { token: string; quotaKey: string; busy: boolean }) {
  const [catalog, setCatalog] = useState<ModelCatalog | null>(null);
  const [entitlements, setEntitlements] = useState<Entitlements | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [choice, setChoice] = useState(() => readModelChoice());
  const [open, setOpen] = useState(false);
  const [provider, setProvider] = useState('');
  const [lockedPick, setLockedPick] = useState<ModelOption | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (busy) return undefined;
    let active = true;
    void getModelData(token)
      .then(({ models, usage }) => {
        if (!active) return;
        const next = normalizeModelCatalog(models);
        // A saved choice the plan no longer includes (or a removed model) must not be sent.
        const usable = selectedOptionValue(next, readModelChoice());
        writeModelChoice(usable);
        setChoice(usable);
        setCatalog(next);
        setEntitlements(normalizeEntitlements(usage));
        setFailed(false);
      })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [token, busy, attempt]);

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const options = useMemo(() => (catalog ? buildModelOptions(catalog) : []), [catalog]);
  const providers = useMemo(() => [...new Set(options.flatMap((option) => option.provider ?? []))].sort(), [options]);

  if (!catalog) {
    return (
      <div className="lib-model">
        <button type="button" className="lib-model-chip" disabled={!failed} onClick={() => setAttempt((value) => value + 1)}>
          <Sparkles size={13} aria-hidden="true" />
          <span>{failed ? 'Models unavailable · Retry' : 'Loading AI models…'}</span>
        </button>
      </div>
    );
  }
  if (catalog.models.length === 0) return null;

  const value = selectedOptionValue(catalog, choice);
  const current = catalog.models.find((model) => model.id === (value === 'auto' ? catalog.default : value));
  const quota = quotaForModel(entitlements, current, quotaKey);
  const left = quotaShortText(quota);
  const health = quota ? quotaHealth(quota, current?.credits) : 'ok';
  const activeProvider = providers.includes(provider) ? provider : '';
  const shown = activeProvider ? options.filter((option) => !option.provider || option.provider === activeProvider) : options;

  function choose(option: ModelOption) {
    if (option.locked) {
      setLockedPick(option);
      return;
    }
    writeModelChoice(option.value);
    setChoice(option.value);
    setLockedPick(null);
    setOpen(false);
  }

  return (
    <div className="lib-model" ref={rootRef}>
      <button
        type="button"
        className="lib-model-chip"
        aria-haspopup="true"
        aria-expanded={open}
        aria-label={`AI model: ${current?.display_name ?? 'Auto'}. Change model`}
        onClick={() => { setOpen((was) => !was); setLockedPick(null); }}
      >
        <Sparkles size={13} aria-hidden="true" />
        <span className="lib-model-chip-name" dir="auto">{current?.display_name ?? 'Auto'}</span>
        {value === 'auto' && <span className="lib-model-auto">Auto</span>}
        {current?.speed && <Speed speed={current.speed} />}
        {left && <span className={`lib-model-left is-${health}`}>{left}</span>}
        <ChevronDown size={13} aria-hidden="true" />
      </button>

      {open && (
        <div className="lib-model-pop" role="dialog" aria-label="Choose AI model">
          {providers.length > 1 && (
            <div className="lib-model-filter" role="group" aria-label="Filter by provider">
              {['', ...providers].map((name) => (
                <button key={name || 'all'} type="button" aria-pressed={activeProvider === name} onClick={() => setProvider(name)}>
                  {name || 'All'}
                </button>
              ))}
            </div>
          )}
          <div className="lib-model-list" role="radiogroup" aria-label="AI model">
            {shown.map((option, index) => (
              <div key={option.value}>
                {option.group && option.group !== shown[index - 1]?.group && (
                  <div className="lib-model-section">
                    {option.locked && <Lock size={10} aria-hidden="true" />}
                    <span>{option.group}</span>
                    {option.locked && <a href="/pricing">Upgrade</a>}
                  </div>
                )}
                <button
                  type="button"
                  role="radio"
                  aria-checked={option.value === value}
                  aria-disabled={option.locked || undefined}
                  title={option.description}
                  className={`lib-model-option${option.value === value ? ' is-selected' : ''}${option.locked ? ' is-locked' : ''}`}
                  onClick={() => choose(option)}
                >
                  <span className="lib-model-text">
                    <span className="lib-model-title">
                      <span dir="auto">{option.label}</span>
                      {option.speed && <Speed speed={option.speed} />}
                    </span>
                    <small dir="auto">{option.meta ?? option.description}</small>
                  </span>
                  {option.value === value && <Check size={14} aria-hidden="true" />}
                </button>
              </div>
            ))}
          </div>
          {lockedPick && (
            <p className="lib-model-note" role="status">
              {lockedPick.label} {lockedPick.requiredPlan ? `is included in the ${lockedPick.requiredPlan} plan.` : 'is not included in your plan.'}{' '}
              <a href="/pricing">See plans</a>
            </p>
          )}
        </div>
      )}
    </div>
  );
}
