import { ensureOk, readJson } from '../../../infrastructure/api/api-errors';
import { authenticatedFetch } from '../../auth/services/auth.service';
import { flatFileName, sanitizeExportName, type ExportDocument, type ExportPlan } from './export-plan';
import type { ExportKind, ExportScope } from './markdown-export';

/** Export side effects: Notion via the backend; Obsidian, PDF, Word, Markdown and TXT locally. */

export type ExportResult = { message: string; url?: string; linkLabel?: string };

/**
 * Work that must start synchronously inside the click handler, before any
 * `await`, or Chrome drops the user gesture: the optional `downloads`
 * permission prompt.
 */
export type ExportGesture = { downloadsPermission: Promise<boolean> | null };

export function beginExportGesture(destination: ExportPlan['destination']): ExportGesture {
  // Obsidian/Notion: never open a blank tab up front. It takes focus from the side panel,
  // and Chrome refuses a clipboard write from a page without focus.
  // PDF and Word are one file each: they download at once, without asking for anything.
  const saves = destination === 'markdown' || destination === 'txt';
  return { downloadsPermission: saves ? requestDownloadsPermission() : null };
}

function requestDownloadsPermission(): Promise<boolean> {
  try {
    return chrome.permissions.request({ permissions: ['downloads'] }).catch(() => false);
  } catch {
    return Promise.resolve(false);
  }
}

/** POST /exports/notion — builds `Noetix/<section>/<name>/<Document>` under the user's target page. */
export async function exportToNotion(apiBase: string, input: {
  contentId: string;
  name: string;
  scope: ExportScope;
  documents: Array<{ kind: ExportKind; markdown: string }>;
}): Promise<{ page_url: string; documents?: Array<{ kind: ExportKind; page_url: string }> }> {
  const response = await authenticatedFetch(apiBase, '/exports/notion', {
    method: 'POST',
    body: JSON.stringify({ content_id: input.contentId, name: input.name, scope: input.scope, documents: input.documents }),
  });
  const result = await readJson<{ page_url?: string; documents?: Array<{ kind: ExportKind; page_url: string }> }>(response, 'Notion export failed');
  if (!result.page_url) throw new Error('Notion export failed.');
  return { page_url: result.page_url, documents: result.documents };
}

/** POST /exports/obsidian — Obsidian itself is a local hand-off; this spends the shared
 *  Notion/Obsidian export allowance and records the export in the user's history, so a plan
 *  that has run out refuses before Obsidian opens. */
export async function trackObsidianExport(apiBase: string, input: { contentId: string | null; scope: ExportScope }): Promise<void> {
  const response = await authenticatedFetch(apiBase, '/exports/obsidian', {
    method: 'POST',
    body: JSON.stringify({ content_id: input.contentId, scope: input.scope }),
  });
  await ensureOk(response, 'Obsidian export failed');
}

/** Copies Markdown and opens Obsidian's "new note from clipboard" link at a vault-relative path. */
export async function openInObsidian(markdown: string, vaultPath: string): Promise<void> {
  await copyText(markdown);
  await launchAppUrl(`obsidian://new?file=${encodeURIComponent(vaultPath)}&clipboard=true&overwrite=true&paneType=tab`);
}

async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch (error) {
    // The user may have clicked back into the page while the export was being recorded.
    // The older copy command works without focus thanks to the clipboardWrite permission.
    const field = document.createElement('textarea');
    field.value = text;
    document.body.append(field);
    field.select();
    const copied = document.execCommand('copy');
    field.remove();
    if (!copied) throw error;
  }
}

/**
 * Hands an app link (`obsidian://`) to the current tab: the page stays as it is, and
 * Chrome's "Open Obsidian?" prompt stays up until answered. A new tab would be left blank,
 * or closed along with the prompt.
 */
async function launchAppUrl(url: string): Promise<void> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id === undefined) openLink(url);
  else await chrome.tabs.update(tab.id, { url });
}

/** Opens a web page in a new tab. */
function openLink(url: string): void {
  const link = document.createElement('a');
  link.href = url;
  link.target = '_blank';
  link.rel = 'noreferrer';
  document.body.append(link);
  link.click();
  link.remove();
}

/** Browser download of one text file into the Downloads folder (flat name). */
export function downloadFile(filename: string, content: string, mimeType = 'text/markdown;charset=utf-8'): void {
  downloadBlob(filename, new Blob([content], { type: mimeType }));
}

/** Browser download of one file into the Downloads folder (flat name). */
function downloadBlob(filename: string, blob: Blob): void {
  const blobUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = blobUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1_000);
}

/**
 * Saves files under `Downloads/Noetix/<section>/<name>/`, replacing earlier
 * exports. Without the `downloads` permission, folders cannot be created, so
 * each file is saved with its path flattened into the name.
 */
async function saveFiles(folder: string[], files: Array<{ path: string; blob: Blob }>, permitted: boolean): Promise<string> {
  if (!permitted || typeof chrome.downloads?.download !== 'function') {
    for (const file of files) downloadBlob(flatFileName(file.path), file.blob);
    return 'your Downloads folder';
  }
  for (const file of files) {
    const blobUrl = URL.createObjectURL(file.blob);
    try {
      await chrome.downloads.download({ url: blobUrl, filename: file.path, conflictAction: 'overwrite', saveAs: false });
    } finally {
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 10_000);
    }
  }
  return `Downloads/${folder.join('/')}`;
}

const permittedDownloads = (gesture: ExportGesture) => gesture.downloadsPermission ?? Promise.resolve(false);

/** Whether `downloads` was granted earlier (a Markdown export asks for it), checked without asking. */
async function hasDownloadsPermission(): Promise<boolean> {
  try {
    return typeof chrome.downloads?.download === 'function' && await chrome.permissions.contains({ permissions: ['downloads'] });
  } catch {
    return false;
  }
}

/**
 * Saves one PDF or Word document. With `downloads` already granted it joins the
 * `Downloads/Noetix/…` folders; otherwise it downloads at once under its own name.
 */
async function saveDocument(plan: ExportPlan, document: ExportDocument, blob: Blob): Promise<string> {
  const extension = document.path.slice(document.path.lastIndexOf('.'));
  if (await hasDownloadsPermission()) {
    const where = await saveFiles(plan.folder, [{ path: document.path, blob }], true);
    return `“${document.path.split('/').pop()}” to ${where}`;
  }
  const name = `${sanitizeExportName(document.title, plan.name)}${extension}`;
  downloadBlob(name, blob);
  return `“${name}” to your Downloads folder`;
}

/** Runs a planned export. */
export async function runExport(plan: ExportPlan, context: { apiBase: string; contentId: string | null; gesture: ExportGesture }): Promise<ExportResult> {
  const { gesture } = context;
  if (!plan.documents.length) throw new Error('There is nothing to export yet.');
  switch (plan.destination) {
    case 'markdown':
    case 'txt': {
      const files = plan.documents.map((document) => ({ path: document.path, blob: new Blob([document.content], { type: document.mimeType }) }));
      const where = await saveFiles(plan.folder, files, await permittedDownloads(gesture));
      const count = plan.documents.length;
      return { message: `Saved ${count} ${plan.destination === 'txt' ? 'text' : 'Markdown'} file${count > 1 ? 's' : ''} to ${where}.` };
    }
    case 'word':
    case 'pdf': {
      const document = plan.documents[0]!;
      // Each writer is only downloaded by people who export to that format.
      const blob = plan.destination === 'word'
        ? await (await import('./word-export')).wordDocumentBlob(document)
        : await (await import('./pdf-export')).pdfDocumentBlob(document);
      return { message: `Saved ${await saveDocument(plan, document, blob)}.` };
    }
    case 'obsidian': {
      await trackObsidianExport(context.apiBase, { contentId: context.contentId, scope: plan.scope });
      const document = plan.documents[0]!;
      await openInObsidian(document.content, document.path);
      // A browser cannot tell whether Obsidian is installed, so the way out is always offered.
      return {
        message: `Opening “${document.path}” in Obsidian. Allow your browser to open the app if asked. Nothing opened? Your note is copied: install Obsidian and export again, or paste it anywhere.`,
        url: 'https://obsidian.md/download',
        linkLabel: 'Get Obsidian',
      };
    }
    case 'notion': {
      if (!context.contentId) throw new Error('Load this content before exporting it to Notion.');
      const result = await exportToNotion(context.apiBase, {
        contentId: context.contentId,
        name: plan.name,
        scope: plan.scope,
        documents: plan.documents.flatMap((document) => document.kind === 'all' ? [] : [{ kind: document.kind, markdown: document.content }]),
      });
      openLink(result.page_url);
      return { message: `Saved to Notion under ${plan.folder.join(' › ')}.`, url: result.page_url };
    }
  }
}
