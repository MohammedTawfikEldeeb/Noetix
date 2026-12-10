import { useEffect, useRef } from 'react';
import { ensureSlideStyles, fitAll, frameHtml, getField, isMultilineField, loadSlideFonts, type Deck } from '@noetix/slides';
import { heightFor } from './SlideFrame';

const editableMode = (() => {
  if (typeof document === 'undefined') return 'true';
  const probe = document.createElement('div');
  probe.contentEditable = 'plaintext-only';
  return probe.contentEditable === 'plaintext-only' ? 'plaintext-only' : 'true';
})();

/** Draws the slide and makes its texts editable; focuses `focusPath` again if given. */
async function paint(element: HTMLElement, deck: Deck, index: number, width: number, focusPath: string | null): Promise<void> {
  // Never redraw under a text being typed into (a resize mid-edit); the commit redraws it.
  const active = document.activeElement;
  if (!focusPath && active instanceof HTMLElement && element.contains(active) && active.classList.contains('is-editing')) return;
  ensureSlideStyles();
  element.innerHTML = frameHtml(deck, index, width);
  for (const node of element.querySelectorAll<HTMLElement>('[data-field]')) {
    node.contentEditable = editableMode;
    node.spellcheck = true;
    node.tabIndex = 0;
    node.setAttribute('role', 'textbox');
    node.setAttribute('aria-label', node.dataset.field ?? 'Text');
  }
  const target = focusPath ? element.querySelector<HTMLElement>(`[data-field="${CSS.escape(focusPath)}"]`) : null;
  if (target) {
    target.focus();
    const range = document.createRange();
    range.selectNodeContents(target);
    range.collapse(false);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);
  }
  await loadSlideFonts(deck.theme, deck.language);
  if (element.isConnected && !element.querySelector('.is-editing')) fitAll(element);
}

/**
 * The slide being edited. Every text on it is editable in place: focusing one shows its raw
 * text (with the *highlight* marks), and leaving it commits the change as one undoable edit.
 */
export function SlideStage({ deck, index, width, onCommit }: {
  deck: Deck;
  index: number;
  width: number;
  onCommit: (path: string, value: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const commitRef = useRef(onCommit);
  commitRef.current = onCommit;
  const slide = deck.slides[index];
  // The field the user moved to while the previous one was being committed.
  const nextFocus = useRef<string | null>(null);

  useEffect(() => {
    const element = ref.current;
    if (!element || width <= 0 || !slide) return;
    const focusPath = nextFocus.current;
    nextFocus.current = null;
    void paint(element, deck, index, width, focusPath);
  }, [deck, index, width, slide]);

  useEffect(() => {
    const element = ref.current;
    if (!element || !slide) return;
    const fieldOf = (target: EventTarget | null) => (target instanceof HTMLElement ? target.closest<HTMLElement>('[data-field]') : null);
    const raw = new WeakMap<HTMLElement, string>();
    const shown = new WeakMap<HTMLElement, string>();

    const onFocusIn = (event: FocusEvent) => {
      const node = fieldOf(event.target);
      if (!node?.dataset.field) return;
      const value = getField(slide, node.dataset.field) ?? '';
      raw.set(node, value);
      shown.set(node, node.innerHTML);
      node.textContent = value;
      node.classList.add('is-editing');
    };
    const onFocusOut = (event: FocusEvent) => {
      const node = fieldOf(event.target);
      if (!node?.dataset.field) return;
      node.classList.remove('is-editing');
      const before = raw.get(node);
      const multiline = isMultilineField(node.dataset.field);
      const after = (multiline ? node.innerText : node.textContent ?? '').replace(/ /g, ' ');
      const value = multiline ? after.replace(/\n$/, '') : after.replace(/\s+/g, ' ').trim();
      if (before !== undefined && value !== before) {
        nextFocus.current = fieldOf(event.relatedTarget)?.dataset.field ?? null;
        commitRef.current(node.dataset.field, value);
      } else {
        node.innerHTML = shown.get(node) ?? node.innerHTML;
        fitAll(element);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      const node = fieldOf(event.target);
      if (!node?.dataset.field) return;
      if (event.key === 'Escape') {
        node.textContent = raw.get(node) ?? node.textContent;
        node.blur();
      } else if (event.key === 'Enter' && !isMultilineField(node.dataset.field)) {
        event.preventDefault();
        node.blur();
      }
    };
    const onPaste = (event: ClipboardEvent) => {
      if (editableMode === 'plaintext-only' || !fieldOf(event.target)) return;
      event.preventDefault();
      document.execCommand('insertText', false, event.clipboardData?.getData('text/plain') ?? '');
    };
    element.addEventListener('focusin', onFocusIn);
    element.addEventListener('focusout', onFocusOut);
    element.addEventListener('keydown', onKeyDown);
    element.addEventListener('paste', onPaste);
    return () => {
      element.removeEventListener('focusin', onFocusIn);
      element.removeEventListener('focusout', onFocusOut);
      element.removeEventListener('keydown', onKeyDown);
      element.removeEventListener('paste', onPaste);
    };
  }, [deck, index, width, slide]);

  return <div ref={ref} className="deck-stage-slide" style={{ width, height: heightFor(width) }} />;
}
