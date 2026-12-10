/**
 * A note as returned by the backend `notes` resource. Shared by YouTube and
 * webpage content: YouTube notes carry `start_seconds`; webpage notes anchor
 * to their quoted `source_text` (the schema has no structured text anchor).
 */
export type Note = {
  id: string;
  body: string;
  start_seconds?: number | null;
  source_text?: string | null;
  instruction?: string | null;
  created_at?: string | null;
};

export type NoteCreateInput = {
  body: string;
  start_seconds?: number | null;
  source_text?: string | null;
  instruction?: string | null;
};
