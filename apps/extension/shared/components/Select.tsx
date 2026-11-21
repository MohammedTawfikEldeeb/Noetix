import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Check, ChevronDown } from 'lucide-react';

export interface SelectOption {
  value: string;
  /** Options sharing a group are listed under one heading; keep them adjacent. */
  group?: string;
}

/**
 * Accessible single-select dropdown (WAI-ARIA listbox). Replaces the browser's
 * native <select>, whose popup cannot be styled. Callers supply how an option
 * looks; this owns the open state, keyboard handling and focus.
 *
 * A locked option stays visible and keyboard-reachable but is not selectable:
 * choosing it calls `onLockedChoose` instead of `onChange`.
 */
export function Select<T extends SelectOption>({
  options,
  value,
  onChange,
  renderValue,
  renderOption,
  renderAccessory,
  isLocked,
  onLockedChoose,
  disabled,
  className,
  ariaLabel,
}: {
  options: readonly T[];
  value: string;
  onChange: (value: string) => void;
  renderValue: (option: T) => ReactNode;
  renderOption: (option: T) => ReactNode;
  /** Trailing content for an option; defaults to a check mark on the selected one. */
  renderAccessory?: (option: T, selected: boolean) => ReactNode;
  isLocked?: (option: T) => boolean;
  onLockedChoose?: (option: T) => void;
  disabled?: boolean;
  className?: string;
  ariaLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const listId = useId();
  const selectedIndex = Math.max(0, options.findIndex((option) => option.value === value));
  const selected = options[selectedIndex];

  const openList = () => {
    if (disabled) return;
    setActiveIndex(selectedIndex);
    setOpen(true);
  };
  const close = (restoreFocus = true) => {
    setOpen(false);
    if (restoreFocus) triggerRef.current?.focus();
  };
  const choose = (index: number) => {
    const option = options[index];
    if (option) {
      if (isLocked?.(option)) onLockedChoose?.(option);
      else if (option.value !== value) onChange(option.value);
    }
    close();
  };

  useEffect(() => {
    if (!open) return;
    listRef.current?.focus({ preventScroll: true });
    const onPointerDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) close(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [open]);

  // Keep the highlighted option visible while navigating with the keyboard.
  useEffect(() => {
    if (open) document.getElementById(`${listId}-${activeIndex}`)?.scrollIntoView({ block: 'nearest' });
  }, [open, activeIndex, listId]);

  const onTriggerKeyDown = (event: KeyboardEvent) => {
    if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(event.key)) {
      event.preventDefault();
      openList();
    }
  };

  const onListKeyDown = (event: KeyboardEvent) => {
    const last = options.length - 1;
    switch (event.key) {
      case 'ArrowDown': event.preventDefault(); setActiveIndex((index) => Math.min(last, index + 1)); break;
      case 'ArrowUp': event.preventDefault(); setActiveIndex((index) => Math.max(0, index - 1)); break;
      case 'Home': event.preventDefault(); setActiveIndex(0); break;
      case 'End': event.preventDefault(); setActiveIndex(last); break;
      case 'Enter':
      case ' ': event.preventDefault(); choose(activeIndex); break;
      case 'Escape': event.preventDefault(); close(); break;
      case 'Tab': close(false); break;
    }
  };

  if (!selected) return null;

  return (
    <div className={`lang-select${className ? ` ${className}` : ''}`} ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className={`lang-select-trigger${open ? ' is-open' : ''}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={() => (open ? close() : openList())}
        onKeyDown={onTriggerKeyDown}
      >
        <span className="lang-select-value">{renderValue(selected)}</span>
        <ChevronDown size={15} className="lang-select-chevron" aria-hidden="true" />
      </button>
      {open && (
        <ul
          ref={listRef}
          id={listId}
          className="lang-select-list"
          role="listbox"
          tabIndex={-1}
          aria-label={ariaLabel}
          aria-activedescendant={`${listId}-${activeIndex}`}
          onKeyDown={onListKeyDown}
        >
          {options.map((option, index) => {
            const isSelected = option.value === selected.value;
            const locked = isLocked?.(option) ?? false;
            return [
              option.group && option.group !== options[index - 1]?.group
                ? <li key={`group-${option.group}`} role="presentation" className="lang-select-group" dir="auto">{option.group}</li>
                : null,
              <li
                key={option.value}
                id={`${listId}-${index}`}
                role="option"
                aria-selected={isSelected}
                aria-disabled={locked || undefined}
                className={`lang-select-option${index === activeIndex ? ' is-active' : ''}${isSelected ? ' is-selected' : ''}${locked ? ' is-locked' : ''}`}
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() => choose(index)}
              >
                <span className="lang-select-option-text">{renderOption(option)}</span>
                {renderAccessory ? renderAccessory(option, isSelected) : isSelected && <Check size={14} aria-hidden="true" />}
              </li>,
            ];
          })}
        </ul>
      )}
    </div>
  );
}
