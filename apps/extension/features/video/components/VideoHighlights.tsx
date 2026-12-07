import type { CSSProperties } from 'react';
import { Download, Pencil, Play, Trash2 } from 'lucide-react';
import { StartState } from '../../../shared/components/StartState';
import { containsArabic, formatTimestamp } from '../../../shared/utils/text';
import { ColorFiltered } from '../../highlights/components/ColorFiltered';
import type { Highlight } from '../../highlights/types/highlight.types';
import { videoRange } from '../../highlights/utils/highlight.utils';
import type { Note } from '../../notes/types/note.types';
import { noteForHighlight } from '../utils/highlight-notes';
import { sortByTime } from '../utils/transcript-anchor';

/** The video's highlights in playback order, each with its annotation. */
export function VideoHighlights({ highlights, notes, onJump, onEdit, onDelete, onExport }: {
  highlights: readonly Highlight[];
  notes: readonly Note[];
  onJump: (seconds: number) => void;
  onEdit: (highlight: Highlight) => void;
  onDelete: (highlightId: string) => void;
  onExport: () => void;
}) {
  return <div className="webpage-workspace">
    <div className="summary-heading"><h2>Highlights <small>{highlights.length}</small></h2><button type="button" className="export-open-button" disabled={!highlights.length} onClick={onExport}><Download size={13}/>Export</button></div>
    {highlights.length ? <ColorFiltered highlights={sortByTime(highlights)}>{(shown) => shown.map((item, index) => {
      const start = videoRange(item.anchor_data)?.start;
      const note = noteForHighlight(item, notes);
      return <article className={`webpage-card highlight-card video-highlight ${item.color}`} style={{ '--i': Math.min(index, 6) } as CSSProperties} key={item.id}>
        <div className="video-highlight-body">
          {start !== undefined && <button type="button" className="video-highlight-time" onClick={() => onJump(start)}><Play size={9} fill="currentColor"/>{formatTimestamp(start)}</button>}
          <span className="webpage-highlight-quote" dir={containsArabic(item.selected_text) ? 'rtl' : 'ltr'}><mark>{item.selected_text}</mark></span>
          {note && <p className="video-highlight-note" dir="auto">{note.body}</p>}
        </div>
        <button title="Edit color or note" onClick={() => onEdit(item)}><Pencil size={13}/></button>
        <button title="Remove highlight" onClick={() => onDelete(item.id)}><Trash2 size={14}/></button>
      </article>;
    })}</ColorFiltered> : <StartState title={<>Mark what’s <mark>worth keeping</mark></>}>Select a passage in the transcript, pick a color and press <strong>Add highlight</strong>.</StartState>}
  </div>;
}
