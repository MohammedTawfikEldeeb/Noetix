import { describe, expect, it } from 'vitest';
import { isTakeawayNote, looksDrafted, noteBlocks } from '../features/notes/utils/note-shape';

const drafted = 'A running container is not always a working one.\n\n- Check the logs and exit code.\n- Wait for service_healthy.';

describe('note shape', () => {
  it('reads a draft as a takeaway followed by points', () => {
    expect(noteBlocks(drafted)).toEqual([
      { type: 'text', text: 'A running container is not always a working one.' },
      { type: 'list', items: ['Check the logs and exit code.', 'Wait for service_healthy.'] },
    ]);
    expect(isTakeawayNote(drafted)).toBe(true);
  });

  it('accepts other bullet marks, CRLF, Arabic and points spaced apart', () => {
    const body = 'الحاوية الشغالة مش دايمًا سليمة.\r\n• راجع اللوجز.\r\n\r\n• استنى لحد ما تبقى healthy.';
    expect(isTakeawayNote(body)).toBe(true);
    expect(noteBlocks(body)[1]).toEqual({ type: 'list', items: ['راجع اللوجز.', 'استنى لحد ما تبقى healthy.'] });
  });

  it('keeps ordinary writing as paragraphs with their line breaks', () => {
    expect(noteBlocks('first line\nsecond line\n\nanother -5 paragraph')).toEqual([
      { type: 'text', text: 'first line\nsecond line' },
      { type: 'text', text: 'another -5 paragraph' },
    ]);
    expect(looksDrafted('revisit this before the exam')).toBe(false);
    expect(looksDrafted('todo\n- read it again')).toBe(false);
  });

  it('still recognises drafts saved with the old labels', () => {
    expect(looksDrafted('Main idea: a container can restart forever.\n\nUseful detail: check the logs.')).toBe(true);
    expect(looksDrafted('**Main idea:** a container can restart forever.')).toBe(true);
  });
});
