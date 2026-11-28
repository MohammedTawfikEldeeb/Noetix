import { getApiBase } from '../PreferencesPage';
import type {
  ChatMessage,
  LibraryHighlight,
  LibraryItemDetail,
  LibraryListResponse,
  LibraryNote,
  NotionExportResponse,
  SourceType,
} from './library.types';

async function readApiError(response: Response, fallback: string): Promise<string> {
  try {
    const body = (await response.json()) as { detail?: unknown; error?: { message?: unknown } };
    if (typeof body?.error?.message === 'string' && body.error.message.trim()) return body.error.message;
    if (typeof body?.detail === 'string' && body.detail.trim()) return body.detail;
  } catch {
    /* Non-JSON error body falls back to status text. */
  }
  return response.statusText ? `${fallback} (${response.status})` : fallback;
}

async function apiJson<T>(token: string, path: string, init: RequestInit = {}, fallback = 'Request failed'): Promise<T> {
  const response = await fetch(`${getApiBase()}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers || {}),
    },
  });
  if (!response.ok) throw new Error(await readApiError(response, fallback));
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

export async function listLibrary(
  token: string,
  params: { sourceType?: SourceType | 'all'; q?: string; limit?: number; offset?: number } = {},
): Promise<LibraryListResponse> {
  const search = new URLSearchParams();
  search.set('limit', String(params.limit ?? 30));
  search.set('offset', String(params.offset ?? 0));
  if (params.sourceType && params.sourceType !== 'all') search.set('source_type', params.sourceType);
  if (params.q?.trim()) search.set('q', params.q.trim());
  return apiJson<LibraryListResponse>(token, `/content/library?${search.toString()}`, {}, 'Could not load your library');
}

export async function getLibraryItem(
  token: string,
  sourceType: SourceType,
  sourceId: string,
): Promise<LibraryItemDetail> {
  const endpoint = `/content/${sourceType}/${encodeURIComponent(sourceId)}`;
  const raw = await apiJson<Record<string, unknown>>(token, endpoint, {}, 'Could not load this item');
  return {
    id: String(raw.id),
    source_type: sourceType,
    source_id: sourceId,
    url: String(raw.url ?? ''),
    title: String(raw.title ?? 'Untitled'),
    author: typeof raw.author === 'string' ? raw.author : null,
    page_count: typeof raw.page_count === 'number' ? raw.page_count : undefined,
    size_class: raw.size_class === 'small' || raw.size_class === 'large' ? raw.size_class : undefined,
    index_status: typeof raw.index_status === 'string' ? raw.index_status : undefined,
    summary: (raw.summary as LibraryItemDetail['summary']) ?? null,
    selection_summaries: Array.isArray(raw.selection_summaries) ? raw.selection_summaries : [],
    notes: Array.isArray(raw.notes) ? (raw.notes as LibraryNote[]) : [],
    highlights: Array.isArray(raw.highlights) ? (raw.highlights as LibraryHighlight[]) : [],
    conversations: Array.isArray(raw.conversations) ? (raw.conversations as LibraryItemDetail['conversations']) : [],
    transcript: (raw.transcript as LibraryItemDetail['transcript']) ?? null,
  };
}

export async function deleteLibraryItem(token: string, contentId: string): Promise<void> {
  await apiJson<void>(token, `/content/${encodeURIComponent(contentId)}`, { method: 'DELETE' }, 'Could not delete item');
}

export async function getConversation(
  token: string,
  conversationId: string,
): Promise<{ id: string; title: string; messages: ChatMessage[] }> {
  return apiJson(token, `/chat/conversations/${encodeURIComponent(conversationId)}`, {}, 'Could not load conversation');
}

export async function streamChatMessage(
  token: string,
  input: { contentId: string; conversationId: string | null; body: string },
  onDelta: (delta: string) => void,
): Promise<{ answer: string; conversationId: string | null }> {
  const response = await fetch(`${getApiBase()}/chat/${encodeURIComponent(input.contentId)}/messages`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      body: input.body,
      conversation_id: input.conversationId,
    }),
  });
  if (!response.ok || !response.body) {
    throw new Error(await readApiError(response, 'Could not send message'));
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let answer = '';
  let resolvedConversationId = input.conversationId;

  const processLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) return;
    const payload = trimmed.slice(5).trim();
    if (!payload) return;
    let event: { type?: string; text?: string; conversation_id?: string; message?: string };
    try {
      event = JSON.parse(payload) as typeof event;
    } catch {
      return;
    }
    if (event.type === 'delta' && typeof event.text === 'string') {
      answer += event.text;
      onDelta(event.text);
    } else if (event.type === 'done' && typeof event.conversation_id === 'string') {
      resolvedConversationId = event.conversation_id;
    } else if (event.type === 'error') {
      throw new Error(event.message || 'Assistant failed to respond.');
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let newlineIndex = buffer.indexOf('\n');
    while (newlineIndex !== -1) {
      const line = buffer.slice(0, newlineIndex);
      buffer = buffer.slice(newlineIndex + 1);
      processLine(line);
      newlineIndex = buffer.indexOf('\n');
    }
  }
  if (buffer.trim()) processLine(buffer);

  return { answer: answer.trim(), conversationId: resolvedConversationId };
}

export async function createNote(token: string, contentId: string, body: string): Promise<LibraryNote> {
  return apiJson<LibraryNote>(
    token,
    `/content/${encodeURIComponent(contentId)}/notes`,
    { method: 'POST', body: JSON.stringify({ body }) },
    'Could not save note',
  );
}

export async function updateNote(token: string, noteId: string, body: string): Promise<LibraryNote> {
  return apiJson<LibraryNote>(
    token,
    `/content/notes/${encodeURIComponent(noteId)}`,
    { method: 'PATCH', body: JSON.stringify({ body }) },
    'Could not update note',
  );
}

export async function deleteNote(token: string, noteId: string): Promise<void> {
  await apiJson<void>(token, `/content/notes/${encodeURIComponent(noteId)}`, { method: 'DELETE' }, 'Could not delete note');
}

export async function deleteHighlight(token: string, highlightId: string): Promise<void> {
  await apiJson<void>(
    token,
    `/content/highlights/${encodeURIComponent(highlightId)}`,
    { method: 'DELETE' },
    'Could not remove highlight',
  );
}

export function formatSeconds(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export type ExportDocument = {
  kind: 'summary' | 'highlights' | 'notes' | 'transcript';
  markdown: string;
};

export function buildExportDocuments(detail: LibraryItemDetail): ExportDocument[] {
  const docs: ExportDocument[] = [];
  const summaryParts: string[] = [];
  if (detail.summary?.text?.trim()) summaryParts.push(detail.summary.text.trim());
  for (const item of detail.selection_summaries) {
    if (!item.text.trim()) continue;
    summaryParts.push(`> ${item.selected_text.trim()}\n\n${item.text.trim()}`);
  }
  if (summaryParts.length > 0) {
    docs.push({ kind: 'summary', markdown: summaryParts.join('\n\n---\n\n') });
  }

  if (detail.highlights.length > 0) {
    const body = detail.highlights.map((item) => `> ${item.selected_text.trim()}`).join('\n\n');
    docs.push({ kind: 'highlights', markdown: body });
  }

  const nonBlankNotes = detail.notes.filter((note) => note.body.trim());
  if (nonBlankNotes.length > 0) {
    const body = nonBlankNotes
      .map((note) => {
        const prefix =
          note.start_seconds !== null
            ? `[${formatSeconds(note.start_seconds)}]\n\n`
            : note.source_text?.trim()
            ? `> ${note.source_text.trim()}\n\n`
            : '';
        return `${prefix}${note.body.trim()}`;
      })
      .join('\n\n---\n\n');
    docs.push({ kind: 'notes', markdown: body });
  }

  const segments = detail.transcript?.segments ?? [];
  if (detail.source_type === 'youtube' && segments.length > 0) {
    const body = segments.map((seg) => `- **${formatSeconds(seg.start_seconds)}** ${seg.text.trim()}`).join('\n');
    docs.push({ kind: 'transcript', markdown: body });
  }

  return docs;
}

export async function exportToNotion(token: string, detail: LibraryItemDetail): Promise<NotionExportResponse> {
  const documents = buildExportDocuments(detail);
  if (!documents.length) throw new Error('Nothing to export for this item yet.');
  const scope = documents.length === 1 ? documents[0]!.kind : 'all';
  return apiJson<NotionExportResponse>(
    token,
    '/exports/notion',
    {
      method: 'POST',
      body: JSON.stringify({
        content_id: detail.id,
        name: (detail.title.trim() || 'Untitled').slice(0, 200),
        scope,
        documents,
      }),
    },
    'Could not export to Notion',
  );
}

function markdownToPlainText(markdown: string): string {
  return markdown
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/\*(.+?)\*/g, '$1')
    .replace(/`(.+?)`/g, '$1')
    .replace(/^>\s?/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function downloadLibraryExport(detail: LibraryItemDetail, format: 'md' | 'txt'): void {
  const documents = buildExportDocuments(detail);
  if (!documents.length) return;
  const heading: Record<ExportDocument['kind'], string> = {
    summary: 'Summary',
    highlights: 'Highlights',
    notes: 'Notes',
    transcript: 'Transcript',
  };
  const sections = documents.map((doc) => `## ${heading[doc.kind]}\n\n${doc.markdown}`);
  const header = `# ${detail.title}\n\nSource: ${detail.url}\n`;
  const combined = `${header}\n${sections.join('\n\n')}\n`;
  const content = format === 'txt' ? markdownToPlainText(combined) : combined;

  const safeName = (detail.title || 'noetix-export')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80) || 'noetix-export';

  const blob = new Blob([content], {
    type: format === 'md' ? 'text/markdown;charset=utf-8' : 'text/plain;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${safeName}.${format}`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
