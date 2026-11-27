import { Check, ChevronDown, Quote, WandSparkles, X } from 'lucide-react';

/**
 * The new/edit note form for a text source (webpage or PDF): an optional AI instruction, the
 * selected passage, and the note itself. A new note can be written by hand, kept as just its
 * passage, or drafted by AI from the passage (or from the whole source without one).
 */
export function NoteComposer({
  editing, source, onRemoveSource, body, onBodyChange, instruction, onInstructionChange,
  sourceNoun, onDraft, drafting, draftError, onSave, saving, onClose,
}: {
  editing: boolean;
  /** The selected passage attached to the note, or ''. */
  source: string;
  onRemoveSource: () => void;
  body: string;
  onBodyChange: (value: string) => void;
  instruction: string;
  onInstructionChange: (value: string) => void;
  /** What the AI drafts from when no passage is attached: "page" or "document". */
  sourceNoun: string;
  onDraft: () => void;
  drafting: boolean;
  draftError: string;
  onSave: () => void;
  saving: boolean;
  onClose: () => void;
}) {
  const canSave = Boolean(body.trim() || (!editing && source.trim()));
  return (
    <section className="note-composer note-composer-compact">
      <div className="note-composer-heading">
        <div><h2>{editing ? 'Edit note' : 'New note'}</h2></div>
        <button type="button" className="note-icon-btn" onClick={onClose} title="Close" aria-label="Close"><X size={13} /></button>
      </div>

      {source && (
        <div className="note-source-quote-box">
          <div className="note-source-quote-header">
            <Quote size={10} className="quote-icon" />
            <span>Selected passage</span>
            {!editing && (
              <button type="button" className="note-icon-btn note-source-remove" title="Remove passage" aria-label="Remove passage" onClick={onRemoveSource}><X size={11} /></button>
            )}
          </div>
          <p className="note-source-quote-text" dir="auto">“{source}”</p>
        </div>
      )}

      {!editing && (
        <>
          <details className="note-instruction-disclosure">
            <summary><span><WandSparkles size={12} />AI instruction</span><span>Optional<ChevronDown size={12} /></span></summary>
            <textarea value={instruction} onChange={(event) => onInstructionChange(event.target.value)} placeholder="What should the note focus on?" rows={2} maxLength={1000} />
          </details>
          <div className="note-ai-row">
            <span>Draft from {source ? 'the selected passage' : `this ${sourceNoun}`}</span>
            <button type="button" className="note-ai-button" onClick={onDraft} disabled={drafting}>
              {drafting ? <><span className="button-spinner" />Drafting…</> : <><WandSparkles size={14} />Draft with AI</>}
            </button>
          </div>
        </>
      )}

      <label className="note-body-field">
        <span>Your note</span>
        <textarea className="note-input" dir="auto" rows={3} value={body} onChange={(event) => onBodyChange(event.target.value)} placeholder={editing ? 'Edit your note…' : 'Write your own note, or draft one with AI…'} autoFocus />
      </label>

      {draftError && <p className="note-draft-error" role="alert">{draftError}</p>}

      <div className="note-save-row">
        <span>{source && !body.trim() && !editing ? 'Save now to keep just the passage.' : 'Press save when you’re done.'}</span>
        <button type="button" className="primary-action" onClick={onSave} disabled={!canSave || saving}>
          {saving ? <><span className="button-spinner" />Saving…</> : <><Check size={13} />{editing ? 'Update note' : 'Save note'}</>}
        </button>
      </div>
    </section>
  );
}
