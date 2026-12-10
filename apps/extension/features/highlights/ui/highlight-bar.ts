import { HIGHLIGHT_COLORS, type HighlightColor } from '../types/highlight.types';

/**
 * The "pick a color, then Add highlight" bar. Plain DOM, so the side panel and the YouTube
 * overlay (a content script's shadow root) show the very same thing.
 */

const PAINT: Record<HighlightColor, string> = {
  blue: '#9ec5ff', yellow: '#ffe58d', green: '#a9e7c0', pink: '#ffc0d3', purple: '#d8b4fe', orange: '#fed7aa', red: '#fecaca',
};
const SWATCH: Record<HighlightColor, string> = {
  blue: '#60a5fa', yellow: '#fbbf24', green: '#34d399', pink: '#f472b6', purple: '#a855f7', orange: '#fb923c', red: '#f87171',
};

const CSS_TEXT = `
${HIGHLIGHT_COLORS.map((color) => `::highlight(noetix-t-${color}){background-color:${PAINT[color]};color:#1c1c19}`).join('')}
.nxh-bar{flex:none;display:flex;flex-direction:column;gap:7px;padding:10px;border:1px solid #e9e5dc;border-radius:14px;background:#ffffff;box-shadow:0 14px 30px -24px rgba(34,35,38,0.35);font-family:Inter,system-ui,sans-serif;color:#222326;text-align:start}
.nxh-bar[hidden]{display:none}
.nxh-time{font-size:11px;font-weight:700;color:#1f4fd6}
.nxh-quote{margin:0;font-size:11.5px;line-height:1.45;color:#3a3a40;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.nxh-colors{display:flex;gap:8px}
.nxh-swatch{width:18px;height:18px;padding:0;border:2px solid #fff;border-radius:50%;cursor:pointer;box-shadow:0 0 0 1px rgba(34,35,38,0.14)}
.nxh-swatch[aria-pressed="true"]{box-shadow:0 0 0 2px #1f5ff3}
.nxh-note{width:100%;box-sizing:border-box;min-height:32px;padding:7px 9px;border:1px solid #e2ddd1;border-radius:10px;background:#ffffff;color:#222326;font:12px/1.4 Inter,system-ui,sans-serif;resize:vertical}
.nxh-error{margin:0;font-size:11px;color:#a2281c}
.nxh-error:empty{display:none}
.nxh-actions{display:flex;gap:6px;justify-content:flex-end;align-items:center}
.nxh-actions button{height:30px;padding:0 12px;border:1px solid #e2ddd1;border-radius:999px;background:#ffffff;color:#3a3a40;font:600 11.5px Inter,system-ui,sans-serif;cursor:pointer}
.nxh-actions .nxh-save{border-color:#1f5ff3;background:#1f5ff3;color:#fff}
.nxh-actions .nxh-save:hover{border-color:#1747c2;background:#1747c2}
.nxh-actions .nxh-delete{margin-inline-end:auto;color:#a2281c}
.nxh-actions .nxh-delete[hidden]{display:none}
.nxh-actions button:disabled{opacity:.55;cursor:default}
`;

export type HighlightDraft = {
  /** `edit` changes a saved highlight and offers Delete. */
  mode: 'new' | 'edit';
  quote: string;
  timeLabel: string;
  color: HighlightColor;
  note: string;
};

export type HighlightBarHandlers = {
  onColor: (color: HighlightColor) => void;
  onSave: (input: { color: HighlightColor; note: string }) => void;
  onDelete: () => void;
  onCancel: () => void;
};

export function createHighlightBar(doc: Document, handlers: HighlightBarHandlers) {
  const root = doc.createElement('div');
  root.innerHTML = `<style>${CSS_TEXT}</style>
    <section class="nxh-bar" aria-label="Highlight passage" hidden>
      <span class="nxh-time"></span>
      <p class="nxh-quote" dir="auto"></p>
      <div class="nxh-colors" role="group" aria-label="Highlight color">${HIGHLIGHT_COLORS.map((color) =>
        `<button type="button" class="nxh-swatch" data-color="${color}" style="background:${SWATCH[color]}" aria-label="${color}" title="${color}"></button>`).join('')}</div>
      <textarea class="nxh-note" rows="1" maxlength="4000" dir="auto" placeholder="Add a note (optional)" aria-label="Note"></textarea>
      <p class="nxh-error" role="alert"></p>
      <div class="nxh-actions">
        <button type="button" class="nxh-delete">Delete</button>
        <button type="button" class="nxh-cancel">Cancel</button>
        <button type="button" class="nxh-save">Add highlight</button>
      </div>
    </section>`;
  const find = <T extends HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  const bar = find('.nxh-bar');
  const note = find<HTMLTextAreaElement>('.nxh-note');
  const save = find<HTMLButtonElement>('.nxh-save');
  const remove = find<HTMLButtonElement>('.nxh-delete');
  const swatches = [...root.querySelectorAll<HTMLButtonElement>('.nxh-swatch')];
  let color: HighlightColor = 'yellow';
  let mode: HighlightDraft['mode'] = 'new';
  let busy = false;

  const pick = (next: HighlightColor) => {
    color = next;
    for (const swatch of swatches) swatch.setAttribute('aria-pressed', String(swatch.dataset.color === next));
  };
  const setBusy = (value: boolean) => {
    busy = value;
    save.disabled = remove.disabled = value;
    save.textContent = value ? 'Saving…' : mode === 'edit' ? 'Save' : 'Add highlight';
  };
  const submit = () => { if (!busy) handlers.onSave({ color, note: note.value.trim() }); };

  for (const swatch of swatches) swatch.addEventListener('click', () => { pick(swatch.dataset.color as HighlightColor); handlers.onColor(color); });
  save.addEventListener('click', submit);
  remove.addEventListener('click', () => { if (!busy) handlers.onDelete(); });
  find('.nxh-cancel').addEventListener('click', () => handlers.onCancel());
  note.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); submit(); }
  });

  return {
    element: root,
    show(draft: HighlightDraft) {
      mode = draft.mode;
      find('.nxh-time').textContent = `${draft.mode === 'edit' ? 'Highlight' : 'Selected'} · ${draft.timeLabel}`;
      find('.nxh-quote').textContent = `“${draft.quote}”`;
      find('.nxh-error').textContent = '';
      note.value = draft.note;
      remove.hidden = draft.mode !== 'edit';
      pick(draft.color);
      setBusy(false);
      bar.hidden = false;
    },
    hide() { bar.hidden = true; },
    setBusy,
    setError(message: string) { find('.nxh-error').textContent = message; },
    get open() { return !bar.hidden; },
  };
}

export type HighlightBar = ReturnType<typeof createHighlightBar>;
