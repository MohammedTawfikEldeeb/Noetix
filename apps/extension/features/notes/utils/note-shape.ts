/**
 * How a note's plain text is laid out on its card. An AI draft is a takeaway sentence
 * followed by short "- " points (apps/backend/app/services/notes.py).
 */

export type NoteBlock = { type: 'text'; text: string } | { type: 'list'; items: string[] };

const POINT = /^\s*[-•*]\s+/;

/** Paragraphs and lists, in order. A list needs no blank line around it. */
export function noteBlocks(body: string): NoteBlock[] {
  const blocks: NoteBlock[] = [];
  let paragraph: string[] = [];
  let items: string[] = [];
  const flush = () => {
    if (paragraph.length) blocks.push({ type: 'text', text: paragraph.join('\n') });
    if (items.length) blocks.push({ type: 'list', items });
    paragraph = [];
    items = [];
  };
  for (const line of body.split(/\r?\n/)) {
    if (!line.trim()) {
      // A blank line ends a paragraph, but points spaced apart are still one list.
      if (paragraph.length) flush();
    } else if (POINT.test(line)) {
      if (paragraph.length) flush();
      items.push(line.replace(POINT, '').trim());
    } else {
      if (items.length) flush();
      paragraph.push(line.trim());
    }
  }
  flush();
  return blocks;
}

/** One sentence on its own line, then at least two points and nothing else. */
export function isTakeawayNote(body: string): boolean {
  const [first, second, ...rest] = noteBlocks(body);
  return first?.type === 'text' && !first.text.includes('\n')
    && second?.type === 'list' && second.items.length >= 2 && rest.length === 0;
}

/**
 * Whether the card calls it an AI note. Saved notes carry no such flag, so this goes by
 * shape: today's takeaway and points, or the labels older drafts used.
 */
export function looksDrafted(body: string): boolean {
  return isTakeawayNote(body) || /^\s*(\*\*)?Main idea:/i.test(body) || /^\*\*.*?\*\*/.test(body);
}
