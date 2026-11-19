import { readJson } from '../../../infrastructure/api/api-errors';
import { authenticatedFetch } from '../../auth/services/auth.service';
import type { ExportContentType } from './markdown-export';

/** Export side effects: Notion via the backend, Obsidian/Markdown locally. */

/** POST /exports/notion — creates a page from the saved content; returns its URL. */
export async function exportToNotion(apiBase: string, contentId: string, contentType: ExportContentType): Promise<string> {
  const response = await authenticatedFetch(apiBase, '/exports/notion', {
    method: 'POST',
    body: JSON.stringify({ content_id: contentId, content_type: contentType }),
  });
  const result = await readJson<{ page_url?: string }>(response, 'Notion export failed');
  if (!result.page_url) throw new Error('Notion export failed.');
  return result.page_url;
}

/** Copies Markdown and opens Obsidian's "new note from clipboard" URI. */
export async function openInObsidian(markdown: string, fileTitle: string, targetWindow: Window | null): Promise<void> {
  await navigator.clipboard.writeText(markdown);
  openExternalUrl(`obsidian://new?file=${encodeURIComponent(`Noetix/${fileTitle}.md`)}&clipboard=true&overwrite=true&paneType=tab`, targetWindow);
}

/** Navigates a window pre-opened during the user gesture, or falls back to a link click. */
export function openExternalUrl(url: string, targetWindow: Window | null): void {
  if (targetWindow) {
    targetWindow.location.replace(url);
    return;
  }
  const link = document.createElement('a');
  link.href = url;
  link.target = '_blank';
  link.rel = 'noreferrer';
  document.body.append(link);
  link.click();
  link.remove();
}

export function downloadMarkdown(filename: string, markdown: string): void {
  const blobUrl = URL.createObjectURL(new Blob([markdown], { type: 'text/markdown;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = blobUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1_000);
}
