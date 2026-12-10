import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Check, ChevronUp, Lock, Sparkles } from 'lucide-react';
import { noetixWebBase } from '../../auth/services/web-app';
import { useModelPicker } from '../hooks/useModelPicker';
import { buildModelOptions, quotaForModel, quotaHealth, quotaShortText, selectedOptionValue } from '../utils/model-options';
import { UsageMeter } from './UsageMeter';
import { ModelSpeed } from './ModelSpeed';

/**
 * In the bar above the panel footer (ModelBar): the model in use and what is left of the allowance it
 * spends. Opening it lists every model for switching on the spot, with locked ones pointing at
 * the plan that unlocks them.
 *
 * It reads shared, cached state: opening it makes no request unless the data is stale, and the
 * remaining count follows what the backend returns with each AI response.
 */
export function ModelChip({ apiBase, userId }: { apiBase: string; userId?: string }) {
  const { catalog, entitlements, failed, selected, error, locked, refresh, choose, showLocked, clearLocked } = useModelPicker(apiBase, userId);
  const [open, setOpen] = useState(false);
  const [provider, setProvider] = useState('');
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const options = useMemo(() => (catalog ? buildModelOptions(catalog) : []), [catalog]);
  const providers = useMemo(() => [...new Set(options.flatMap((option) => option.provider ?? []))].sort(), [options]);

  useEffect(() => {
    if (!open) return undefined;
    void refresh(); // a no-op while the cached copy is fresh
    listRef.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
    const onPointerDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [open, refresh]);

  if (!userId) return null;
  // A plan with no selectable models (billing not switched on yet) has nothing to choose.
  if (catalog && catalog.models.length === 0) return null;

  // Always visible once signed in, so the picker is never silently missing: it shows a
  // placeholder while the list loads and a retry if the list could not be loaded.
  if (!catalog) {
    return (
      <div className="model-picker" ref={rootRef}>
        <button type="button" className="model-chip" onClick={() => void refresh(true)} aria-label={failed ? 'AI models unavailable. Retry' : 'Loading AI models'}>
          <Sparkles size={12} aria-hidden="true" />
          <span className="model-chip-name">{failed ? 'Models unavailable · Retry' : 'AI model'}</span>
        </button>
      </div>
    );
  }

  const value = selectedOptionValue(catalog, selected);
  const active = value === 'auto' ? catalog.models.find((model) => model.id === catalog.default) : catalog.models.find((model) => model.id === value);
  // The chip reports the allowance this model actually draws on, so switching to an advanced
  // model shows the advanced count rather than a figure that does not apply.
  const activeQuota = quotaForModel(entitlements, active);
  const remaining = quotaShortText(activeQuota);
  const health = activeQuota ? quotaHealth(activeQuota, active?.credits) : 'ok';

  // Auto stays listed under every filter: it is not tied to a provider.
  const activeProvider = providers.includes(provider) ? provider : '';
  const shown = activeProvider ? options.filter((option) => !option.provider || option.provider === activeProvider) : options;

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') { setOpen(false); rootRef.current?.querySelector<HTMLElement>('.model-chip')?.focus(); return; }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const items = [...(listRef.current?.querySelectorAll<HTMLElement>('[role="radio"]') ?? [])];
    const index = items.indexOf(document.activeElement as HTMLElement);
    event.preventDefault();
    items[Math.max(0, Math.min(items.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)))]?.focus();
  };

  return (
    <div className="model-picker" ref={rootRef} onKeyDown={onKeyDown}>
      <button
        type="button"
        className={`model-chip${open ? ' is-open' : ''}`}
        aria-haspopup="true"
        aria-expanded={open}
        aria-label={`AI model: ${active?.display_name ?? 'Auto'}. Change model`}
        onClick={() => setOpen((current) => !current)}
      >
        <Sparkles size={12} aria-hidden="true" />
        <span className="model-chip-name" dir="auto">{active?.display_name ?? 'Auto'}</span>
        {value === 'auto' && <span className="model-chip-auto">Auto</span>}
        {active?.speed && <ModelSpeed speed={active.speed} />}
        {remaining && <span className={`model-chip-left is-${health}`}>{remaining}</span>}
        <ChevronUp size={12} className="model-chip-chevron" aria-hidden="true" />
      </button>

      {open && (
        <div className="model-pop" role="dialog" aria-label="Choose AI model">
          <div className="model-pop-head">
            <strong>AI model</strong>
            <span className="plan-pill">{entitlements?.plan.name ?? catalog.plan.name}</span>
          </div>
          {providers.length > 1 && (
            <div className="model-filter" role="group" aria-label="Filter by provider">
              {['', ...providers].map((name) => (
                <button key={name || 'all'} type="button" aria-pressed={activeProvider === name} onClick={() => setProvider(name)}>
                  {name || 'All'}
                </button>
              ))}
            </div>
          )}
          <div className="model-pop-list" role="radiogroup" aria-label="AI model" ref={listRef}>
            {shown.map((option, index) => {
              const checked = option.value === value;
              return (
                <div key={option.value}>
                  {option.group && option.group !== shown[index - 1]?.group && (
                    <div className={`model-section${option.locked ? ' is-locked' : ''}`}>
                      {option.locked && <Lock size={10} aria-hidden="true" />}
                      <span>{option.group}</span>
                      {option.locked && <a href={`${noetixWebBase}/pricing`} target="_blank" rel="noreferrer">Upgrade</a>}
                    </div>
                  )}
                  <button
                    type="button"
                    role="radio"
                    aria-checked={checked}
                    aria-disabled={option.locked || undefined}
                    title={option.description}
                    className={`model-pop-option${checked ? ' is-selected' : ''}${option.locked ? ' is-locked' : ''}`}
                    onClick={() => {
                      if (option.locked) { showLocked(option); return; }
                      if (!checked) void choose(option.value).then((saved) => { if (saved) setOpen(false); });
                      else setOpen(false);
                    }}
                  >
                    <span className="model-pop-text">
                      <span className="model-row-title">
                        <span className="model-row-name" dir="auto">{option.label}</span>
                        {option.premium && <Sparkles size={10} className="model-row-premium" aria-label="Premium" />}
                        {option.speed && <ModelSpeed speed={option.speed} />}
                      </span>
                      <span className="model-row-sub" dir="auto">{option.meta ?? option.description}</span>
                    </span>
                    {checked && <Check size={14} aria-hidden="true" />}
                  </button>
                </div>
              );
            })}
          </div>
          {error && <p className="settings-notice error model-pop-notice" role="alert">{error}</p>}
          {locked && (
            <p className="settings-notice upgrade model-pop-notice" role="status">
              {locked.name} {locked.plan ? `is included in the ${locked.plan} plan.` : 'is not included in your plan.'}{' '}
              <a href={`${noetixWebBase}/pricing`} target="_blank" rel="noreferrer" onClick={clearLocked}>See plans</a>
            </p>
          )}
          {entitlements && (
            // Folded away so the models, not the meters, get the height.
            <details className="model-usage">
              <summary><span>Your usage</span><ChevronUp size={12} aria-hidden="true" /></summary>
              <UsageMeter entitlements={entitlements} canUpgrade={catalog.models.some((model) => model.locked)} />
            </details>
          )}
        </div>
      )}
    </div>
  );
}
