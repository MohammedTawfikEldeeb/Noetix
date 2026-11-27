import { useState, type CSSProperties } from 'react';
import { Check, Copy, PenLine, Play, Trash2 } from 'lucide-react';
import { renderInlineMarkdown } from '../../summaries/utils/summary-parser';
import { containsArabic } from '../../../shared/utils/text';
import { isTakeawayNote, looksDrafted, noteBlocks } from '../utils/note-shape';
import type { Note } from '../types/note.types';

/** Past this a quoted passage is folded. */
const LONG_QUOTE_CHARS = 170;
const LONG_PASSAGE_CHARS = 420;

const savedOn = (iso: string | undefined): string | null => {
  const date = iso ? new Date(iso) : null;
  return date && !Number.isNaN(date.getTime()) ? date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : null;
};

/**
 * One saved note, for a webpage or a video: a slip taped to the page. The tape's color says what
 * it is. A webpage note shows the passage it is about above what was written; a video note shows
 * the moment it is pinned to. A passage saved without a comment is the note itself.
 */
export function NoteCard({ note, quote, moment, index = 0, onEdit, onDelete }: {
  note: Note;
  /** The page passage the note is about. */
  quote?: string | null;
  /** The video moment the note is pinned to. */
  moment?: { label: string; onJump: () => void } | null;
  /** Position in the list, for the staggered entrance. */
  index?: number;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const passage = quote?.trim() || '';
  const isPassage = Boolean(passage) && note.body.trim() === passage;
  const kind = isPassage ? 'passage' : looksDrafted(note.body) ? 'ai' : 'own';
  const foldable = isPassage
    ? passage.length > LONG_PASSAGE_CHARS || passage.split('\n').length > 8
    : passage.length > LONG_QUOTE_CHARS;
  const date = savedOn(note.created_at);
  const direction = containsArabic(note.body) ? 'rtl' : 'ltr';

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(note.body);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { /* The clipboard can be refused; the text stays selectable. */ }
  };

  const lines = (text: string) => text.split(/\r?\n/).filter((line) => line.trim());

  return (
    <article className={`nx-note is-${kind}`} style={{ '--i': Math.min(index, 5) } as CSSProperties}>
      {moment && (
        <button type="button" className="nx-note-moment" onClick={moment.onJump} title={`Play from ${moment.label}`}>
          <Play size={9} fill="currentColor" aria-hidden="true" />{moment.label}
        </button>
      )}

      {passage && (
        <blockquote className={`nx-note-quote${foldable && !expanded ? ' is-folded' : ''}`} dir={containsArabic(passage) ? 'rtl' : 'ltr'}>
          {lines(passage).map((line, position) => <p key={position}><mark>{line.trim()}</mark></p>)}
        </blockquote>
      )}
      {foldable && (
        <button type="button" className="nx-note-fold" aria-expanded={expanded} onClick={() => setExpanded((value) => !value)}>
          {expanded ? 'Show less' : 'Show whole passage'}
        </button>
      )}

      {!isPassage && (
        <div className="nx-note-body" dir={direction}>
          {noteBlocks(note.body).map((block, position) => block.type === 'list' ? (
            <ul key={position}>
              {block.items.map((item, row) => <li key={row}>{renderInlineMarkdown(item, `note-${note.id}-${position}-${row}`)}</li>)}
            </ul>
          ) : (
            <p key={position} className={position === 0 && isTakeawayNote(note.body) ? 'nx-note-takeaway' : undefined}>
              {renderInlineMarkdown(block.text, `note-${note.id}-${position}`)}
            </p>
          ))}
        </div>
      )}

      <footer className="nx-note-foot">
        <span>{kind === 'passage' ? 'Saved passage' : kind === 'ai' ? 'AI note' : 'Your note'}{date ? ` · ${date}` : ''}</span>
        <div className="nx-note-actions">
          <button type="button" onClick={() => void copy()} title={copied ? 'Copied' : 'Copy note'} aria-label={copied ? 'Copied' : 'Copy note'} className={copied ? 'is-done' : undefined}>
            {copied ? <Check size={13} /> : <Copy size={13} />}
          </button>
          <button type="button" onClick={onEdit} title="Edit note" aria-label="Edit note"><PenLine size={13} /></button>
          <button type="button" className="is-delete" onClick={onDelete} title="Delete note" aria-label="Delete note"><Trash2 size={13} /></button>
        </div>
      </footer>
    </article>
  );
}
