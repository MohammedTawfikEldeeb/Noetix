import { getApiBase } from '../api-base';
import { parseStreamError, parseWebApiError } from '../billing/billing-errors';
import { modelHeaders } from './model-choice';
import type {
  ChatMessage,
  HighlightColor,
  LibraryHighlight,
  LibraryItemDetail,
  LibraryListResponse,
  LibraryNote,
  NotionExportResponse,
  SourceType,
} from './library.types';
import { highlightStart } from './video-highlights';

async function apiJson<T>(token: string, path: string, init: RequestInit = {}, fallback = 'Request failed'): Promise<T> {
  const response = await fetch(`${getApiBase()}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers || {}),
    },
  });
  if (!response.ok) throw await parseWebApiError(response, fallback);
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

export async function listLibrary(
  token: string,
  params: { sourceType?: SourceType | 'all'; q?: string; limit?: number; offset?: number; hasSlides?: boolean } = {},
): Promise<LibraryListResponse> {
  const search = new URLSearchParams();
  search.set('limit', String(params.limit ?? 30));
  search.set('offset', String(params.offset ?? 0));
  if (params.sourceType && params.sourceType !== 'all') search.set('source_type', params.sourceType);
  if (params.q?.trim()) search.set('q', params.q.trim());
  if (params.hasSlides) search.set('has_slides', 'true');
  return apiJson<LibraryListResponse>(token, `/content/library?${search.toString()}`, {}, 'Could not load your library');
}

function normalizeDetail(
  raw: Record<string, unknown>,
  sourceType: SourceType,
  sourceId: string,
): LibraryItemDetail {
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
    has_cloud_file: typeof raw.has_cloud_file === 'boolean' ? raw.has_cloud_file : undefined,
    file_size_bytes: typeof raw.file_size_bytes === 'number' ? raw.file_size_bytes : null,
    cloud_storage_configured: typeof raw.cloud_storage_configured === 'boolean' ? raw.cloud_storage_configured : undefined,
    summary: (raw.summary as LibraryItemDetail['summary']) ?? null,
    selection_summaries: Array.isArray(raw.selection_summaries) ? raw.selection_summaries : [],
    notes: Array.isArray(raw.notes) ? (raw.notes as LibraryNote[]) : [],
    highlights: Array.isArray(raw.highlights) ? (raw.highlights as LibraryHighlight[]) : [],
    conversations: Array.isArray(raw.conversations) ? (raw.conversations as LibraryItemDetail['conversations']) : [],
    transcript: (raw.transcript as LibraryItemDetail['transcript']) ?? null,
  };
}

export async function getLibraryItem(
  token: string,
  sourceType: SourceType,
  sourceId: string,
): Promise<LibraryItemDetail> {
  const endpoint = `/content/${sourceType}/${encodeURIComponent(sourceId)}`;
  const raw = await apiJson<Record<string, unknown>>(token, endpoint, {}, 'Could not load this item');
  return normalizeDetail(raw, sourceType, sourceId);
}

export async function savePdf(
  token: string,
  input: {
    url: string | null;
    fileName: string | null;
    title: string;
    fileSha256: string;
    pages: string[];
    outline: Array<{ title: string; page: number; depth: number }>;
  },
): Promise<LibraryItemDetail> {
  const raw = await apiJson<Record<string, unknown>>(
    token,
    '/content/pdf',
    {
      method: 'POST',
      body: JSON.stringify({
        url: input.url,
        file_name: input.fileName,
        title: input.title.slice(0, 500),
        file_sha256: input.fileSha256,
        pages: input.pages,
        outline: input.outline,
      }),
    },
    'Could not save this PDF',
  );
  return normalizeDetail(raw, 'pdf', input.fileSha256);
}

export async function deleteLibraryItem(token: string, contentId: string): Promise<void> {
  await apiJson<void>(token, `/content/${encodeURIComponent(contentId)}`, { method: 'DELETE' }, 'Could not delete item');
}

export async function syncPdfToCloud(
  token: string,
  pdfId: string,
  bytes: ArrayBuffer,
): Promise<{ has_cloud_file: boolean; file_size_bytes: number }> {
  const presigned = await apiJson<{ upload_url: string; content_type?: string }>(
    token,
    `/content/pdf/${encodeURIComponent(pdfId)}/upload-url`,
    {
      method: 'POST',
      body: JSON.stringify({ file_size_bytes: bytes.byteLength }),
    },
    'Could not start cloud PDF sync',
  );

  const putRes = await fetch(presigned.upload_url, {
    method: 'PUT',
    headers: { 'Content-Type': presigned.content_type || 'application/pdf' },
    body: bytes,
  });
  if (!putRes.ok) {
    throw new Error(`Cloud storage upload failed (HTTP ${putRes.status}).`);
  }

  return apiJson<{ has_cloud_file: boolean; file_size_bytes: number }>(
    token,
    `/content/pdf/${encodeURIComponent(pdfId)}/confirm-upload`,
    { method: 'POST' },
    'Could not confirm cloud PDF upload',
  );
}

export async function downloadCloudPdfBytes(token: string, pdfId: string): Promise<ArrayBuffer> {
  const presigned = await apiJson<{ download_url: string }>(
    token,
    `/content/pdf/${encodeURIComponent(pdfId)}/download-url`,
    {},
    'Could not fetch cloud PDF link',
  );
  const res = await fetch(presigned.download_url);
  if (!res.ok) {
    throw new Error(`Could not download synced PDF (HTTP ${res.status}).`);
  }
  return res.arrayBuffer();
}

export async function getConversation(
  token: string,
  conversationId: string,
): Promise<{ id: string; title: string; messages: ChatMessage[] }> {
  return apiJson(token, `/chat/conversations/${encodeURIComponent(conversationId)}`, {}, 'Could not load conversation');
}

async function readSse(
  response: Response,
  fallback: string,
  onEvent: (event: Record<string, unknown>) => void,
): Promise<void> {
  if (!response.ok || !response.body) {
    throw await parseWebApiError(response, fallback);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const processLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) return;
    const payload = trimmed.slice(5).trim();
    if (!payload) return;
    let event: Record<string, unknown>;
    try {
      event = JSON.parse(payload) as Record<string, unknown>;
    } catch {
      return;
    }
    if (event.type === 'error') {
      throw parseStreamError(event, fallback);
    }
    onEvent(event);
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
      ...modelHeaders(),
    },
    body: JSON.stringify({
      body: input.body,
      conversation_id: input.conversationId,
    }),
  });

  let answer = '';
  let resolvedConversationId = input.conversationId;
  await readSse(response, 'Could not send message', (event) => {
    if (event.type === 'delta' && typeof event.text === 'string') {
      answer += event.text;
      onDelta(event.text);
    } else if (event.type === 'done' && typeof event.conversation_id === 'string') {
      resolvedConversationId = event.conversation_id;
    }
  });

  return { answer: answer.trim(), conversationId: resolvedConversationId };
}

export async function streamPdfSummary(
  token: string,
  input: { contentId: string; summaryType?: string; forceRegenerate?: boolean },
  handlers: { onDelta: (text: string) => void; onStage?: (message: string) => void },
): Promise<string> {
  const response = await fetch(`${getApiBase()}/summaries/pdf/stream`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...modelHeaders(),
    },
    body: JSON.stringify({
      content_id: input.contentId,
      summary_type: input.summaryType ?? 'detailed',
      force_regenerate: Boolean(input.forceRegenerate),
    }),
  });

  let text = '';
  await readSse(response, 'Could not summarize this PDF', (event) => {
    if (event.type === 'delta' && typeof event.text === 'string' && event.text) {
      text += event.text;
      handlers.onDelta(event.text);
    } else if (event.type === 'stage' && typeof event.message === 'string') {
      handlers.onStage?.(event.message);
    }
  });
  return text.trim();
}

export async function streamSelectionSummary(
  token: string,
  input: { contentId: string; selectionText: string; summaryType?: string },
  onDelta: (text: string) => void,
): Promise<string> {
  const response = await fetch(`${getApiBase()}/summaries/webpage/stream`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...modelHeaders(),
    },
    body: JSON.stringify({
      content_id: input.contentId,
      selection_text: input.selectionText,
      summary_type: input.summaryType ?? 'detailed',
      force_regenerate: false,
    }),
  });

  let text = '';
  await readSse(response, 'Could not summarize this passage', (event) => {
    if (event.type === 'delta' && typeof event.text === 'string' && event.text) {
      text += event.text;
      onDelta(event.text);
    }
  });
  return text.trim();
}

export async function createNote(
  token: string,
  contentId: string,
  body: string,
  sourceText?: string | null,
): Promise<LibraryNote> {
  return apiJson<LibraryNote>(
    token,
    `/content/${encodeURIComponent(contentId)}/notes`,
    { method: 'POST', body: JSON.stringify({ body, source_text: sourceText ?? null }) },
    'Could not save note',
  );
}

export async function draftWebpageNote(
  token: string,
  input: { contentId: string; selectedText: string; instruction: string },
): Promise<{ body: string; source_text?: string }> {
  return apiJson(
    token,
    '/content/webpage-note-draft',
    {
      method: 'POST',
      headers: modelHeaders(),
      body: JSON.stringify({
        content_id: input.contentId,
        selected_text: input.selectedText,
        instruction: input.instruction,
      }),
    },
    'Could not draft note',
  );
}

export async function createHighlight(
  token: string,
  contentId: string,
  input: {
    selected_text: string;
    color: HighlightColor;
    anchor_data: { exact: string; prefix?: string; suffix?: string } | null;
  },
): Promise<LibraryHighlight> {
  return apiJson<LibraryHighlight>(
    token,
    `/content/${encodeURIComponent(contentId)}/highlights`,
    { method: 'POST', body: JSON.stringify(input) },
    'Could not save highlight',
  );
}

export interface BillingEntitlementQuota {
  key: string;
  label: string;
  used: number;
  limit: number | null;
  period: string;
  unlimited: boolean;
  included: boolean;
  resets_at: string | null;
}

export async function getBillingEntitlements(
  token: string,
): Promise<{ plan_id: string; quotas: BillingEntitlementQuota[] }> {
  return apiJson(token, '/billing/entitlements', {}, 'Could not load usage');
}

/** The raw bodies of what the model picker shows; the picker checks their shape. */
export async function getModelData(token: string): Promise<{ models: unknown; usage: unknown }> {
  const [models, usage] = await Promise.all([
    apiJson<unknown>(token, '/models', {}, 'Could not load AI models'),
    // Without the allowances the list still works; only "what is left" is missing.
    apiJson<unknown>(token, '/billing/entitlements', {}, 'Could not load usage').catch(() => null),
  ]);
  return { models, usage };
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
    const body = detail.highlights
      .map((item) => {
        const quoted = `> ${item.selected_text.trim()}`;
        const start = highlightStart(item);
        if (start === null) return quoted;
        return `${quoted}\n\n[${formatSeconds(start)}](https://www.youtube.com/watch?v=${encodeURIComponent(detail.source_id)}&t=${Math.floor(start)}s)`;
      })
      .join('\n\n');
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

/** Obsidian is a hand-off on the user's machine; the server counts and records it. */
export async function trackObsidianExport(token: string, input: { contentId: string; scope: string }): Promise<void> {
  await apiJson<void>(
    token,
    '/exports/obsidian',
    { method: 'POST', body: JSON.stringify({ content_id: input.contentId, scope: input.scope }) },
    'Could not export to Obsidian',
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
