import type { Highlight, HighlightColor } from '../../highlights/types/highlight.types';
import type { Note } from '../../notes/types/note.types';

/**
 * Highlights and notes a signed-out user makes on a webpage. This is
 * user-created data that exists ONLY on this device: it is never part of the
 * evictable cache, and only the user deleting it removes it.
 *
 * Storage key format is unchanged from earlier releases: `noetix.webpageGuest.v1.<pageId>`.
 */
export type GuestPage = {
  url: string;
  title: string;
  highlights: Highlight[];
  notes: Note[];
};

export type GuestPageMutation =
  | { op: 'addHighlight'; highlight: Highlight }
  | { op: 'setHighlightColor'; highlightId: string; color: HighlightColor }
  | { op: 'removeHighlight'; highlightId: string }
  | { op: 'addNote'; note: Note }
  | { op: 'updateNote'; noteId: string; body: string }
  | { op: 'removeNote'; noteId: string };

export const GUEST_PAGE_MESSAGES = {
  read: 'NOETIX_GUEST_PAGE_READ',
  mutate: 'NOETIX_GUEST_PAGE_MUTATE',
} as const;

export type GuestPageReadPayload = { pageId: string };
export type GuestPageMutatePayload = { pageId: string; url: string; title: string; mutation: GuestPageMutation };

export const guestPageStorageKey = (pageId: string) => `noetix.webpageGuest.v1.${pageId}`;

/** Local-only ids are prefixed so they are never sent to backend endpoints. */
export const localId = () => `local-${Date.now()}-${Math.random().toString(36).slice(2)}`;
export const isLocalId = (id: string) => id.startsWith('local-');
