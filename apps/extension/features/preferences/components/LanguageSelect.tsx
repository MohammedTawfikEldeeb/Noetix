import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { LANGUAGE_OPTIONS, languageOption } from '../utils/language-options';

/**
 * Accessible single-select dropdown (WAI-ARIA listbox) for the output language.
 * Replaces the browser's native <select>, whose popup cannot be styled.
 */
export function LanguageSelect({ value, disabled, onChange }: {
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const listId = useId();
  const selected = languageOption(value);
  const selectedIndex = Math.max(0, LANGUAGE_OPTIONS.findIndex((option) => option.value === selected.value));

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
    const option = LANGUAGE_OPTIONS[index];
    if (option && option.value !== value) onChange(option.value);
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
    if (open) listRef.current?.children[activeIndex]?.scrollIntoView({ block: 'nearest' });
  }, [open, activeIndex]);

  const onTriggerKeyDown = (event: KeyboardEvent) => {
    if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(event.key)) {
      event.preventDefault();
      openList();
    }
  };

  const onListKeyDown = (event: KeyboardEvent) => {
    const last = LANGUAGE_OPTIONS.length - 1;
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

  return (
    <div className="lang-select" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className={`lang-select-trigger${open ? ' is-open' : ''}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        disabled={disabled}
        onClick={() => (open ? close() : openList())}
        onKeyDown={onTriggerKeyDown}
      >
        <span className="lang-select-value">
          <span className="lang-select-label" dir="auto">{selected.label}</span>
          {selected.value !== 'auto' && selected.label !== selected.hint && <span className="lang-select-hint">{selected.hint}</span>}
        </span>
        <ChevronDown size={15} className="lang-select-chevron" aria-hidden="true" />
      </button>
      {open && (
        <ul
          ref={listRef}
          id={listId}
          className="lang-select-list"
          role="listbox"
          tabIndex={-1}
          aria-activedescendant={`${listId}-${activeIndex}`}
          onKeyDown={onListKeyDown}
        >
          {LANGUAGE_OPTIONS.map((option, index) => (
            <li
              key={option.value}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={option.value === selected.value}
              className={`lang-select-option${index === activeIndex ? ' is-active' : ''}${option.value === selected.value ? ' is-selected' : ''}`}
              onMouseEnter={() => setActiveIndex(index)}
              onClick={() => choose(index)}
            >
              <span className="lang-select-option-text">
                <span className="lang-select-label" dir="auto">{option.label}</span>
                {option.label !== option.hint && <span className="lang-select-hint">{option.hint}</span>}
              </span>
              {option.value === selected.value && <Check size={14} aria-hidden="true" />}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
