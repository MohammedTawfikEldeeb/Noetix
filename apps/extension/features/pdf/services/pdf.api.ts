import { readJson } from '../../../infrastructure/api/api-errors';
import { readSseStream } from '../../../infrastructure/api/sse';
import { authenticatedFetch } from '../../auth/services/auth.service';
import type { ConversationSummary } from '../../chat/types/chat.types';
import type { SavedSummary } from '../../content/services/content.api';
import type { Highlight } from '../../highlights/types/highlight.types';
import { toHighlight } from '../../highlights/utils/highlight.utils';
import { withSelectedModel } from '../../models/services/model-request';
import type { Note } from '../../notes/types/note.types';
import type { PdfOutlineEntry } from '../utils/pdf-text';

/**
 * Backend PDF endpoints. Shapes mirror `apps/backend/app/routes/content.py` (`_pdf_payload`).
 * The text itself is never sent back: a book can be megabytes and the panel already has it.
 */

export type PdfIndexStatus = 'none' | 'indexing' | 'ready' | 'failed';

export type PdfContent = {
  id: string;
  pdf_id: string;
  url: string;
  title: string;
  text_sha256: string;
  page_count: number;
  size_class: 'small' | 'large';
  index_status: PdfIndexStatus;
  outline: PdfOutlineEntry[];
  summary: SavedSummary | null;
  selection_summaries: { id: string; text: string; selected_text: string }[];
  notes: Note[];
  highlights: Highlight[];
  conversations: ConversationSummary[];
};

const toPdf = (content: PdfContent): PdfContent => ({
  ...content,
  notes: content.notes ?? [],
  conversations: content.conversations ?? [],
  outline: content.outline ?? [],
  selection_summaries: content.selection_summaries ?? [],
  highlights: (content.highlights ?? []).map(toHighlight),
});

/** GET /content/pdf/{pdf_id}: the saved PDF, or null when it is not in the library yet. */
export async function getPdf(apiBase: string, pdfId: string): Promise<PdfContent | null> {
  const response = await authenticatedFetch(apiBase, `/content/pdf/${encodeURIComponent(pdfId)}`);
  if (response.status === 404) return null;
  return toPdf(await readJson<PdfContent>(response, 'Could not load this PDF'));
}

/** POST /content/pdf: stores the page texts; a large PDF starts indexing in the background. */
export async function savePdf(apiBase: string, input: {
  url: string | null;
  fileName: string | null;
  title: string;
  fileSha256: string;
  pages: string[];
  outline: PdfOutlineEntry[];
}): Promise<PdfContent> {
  const response = await authenticatedFetch(apiBase, '/content/pdf', {
    method: 'POST',
    body: JSON.stringify({
      url: input.url,
      file_name: input.fileName,
      title: input.title.slice(0, 500),
      file_sha256: input.fileSha256,
      pages: input.pages,
      outline: input.outline,
    }),
  });
  return toPdf(await readJson<PdfContent>(response, 'Could not save this PDF'));
}

/** POST /content/pdf/ocr-page: one scanned page (a base64 JPEG) read into text. */
export async function readScannedPage(apiBase: string, image: string): Promise<string> {
  const response = await authenticatedFetch(apiBase, '/content/pdf/ocr-page', { method: 'POST', body: JSON.stringify({ image }) });
  return (await readJson<{ text: string }>(response, 'Could not read this page')).text;
}

/**
 * POST /summaries/pdf/stream. A long PDF reports progress ("Reading part 3 of 12…") through
 * `onStage` before the summary text streams in.
 */
export async function streamPdfSummary(
  apiBase: string,
  input: { contentId: string; summaryType: string; forceRegenerate: boolean; userId?: string | null },
  handlers: { onDelta: (text: string) => void; onStage?: (message: string) => void },
): Promise<string> {
  const response = await authenticatedFetch(apiBase, '/summaries/pdf/stream', await withSelectedModel({
    method: 'POST',
    body: JSON.stringify({ content_id: input.contentId, summary_type: input.summaryType, force_regenerate: input.forceRegenerate }),
  }, input.userId));
  let text = '';
  await readSseStream(response, (event) => {
    if (event.type === 'delta' && typeof event.text === 'string' && event.text) {
      text += event.text;
      handlers.onDelta(event.text);
    } else if (event.type === 'stage' && typeof event.message === 'string') {
      handlers.onStage?.(event.message);
    }
  }, 'Could not summarize this PDF');
  return text.trim();
}
