import { useEffect, useId, useMemo, useRef, useState, useCallback, type ReactNode } from 'react';
import { ExternalLink, FileDown, FilePen, FileText, FileType2, FolderOpen, Layers, Lock, X } from 'lucide-react';
import { errorMessage } from '../../../shared/utils/guards';
import { fetchNotionConnection, subscribeToNotionConnection, syncNotionConnectionCache } from '../../preferences/services/preferences.service';
import { fetchEntitlements } from '../../models/services/models.service';
import type { Entitlements } from '../../models/types/models.types';
import { integrationsUrl, noetixWebBase, openNotionConnect } from '../../auth/services/web-app';
import { savePendingExport } from '../services/pending-export.store';
import { UpgradeNotice } from '../../models/components/UpgradeNotice';
import { UpgradeDialog } from '../../models/components/UpgradeDialog';
import {
  availableKinds,
  buildExportPlan,
  defaultExportName,
  exportPathPreview,
  hasContent,
  KIND_TITLE,
  type ExportData,
} from '../services/export-plan';
import { beginExportGesture, runExport, type ExportResult } from '../services/export.service';
import { EXPORT_DESTINATIONS, type ExportDestination, type ExportScope } from '../services/markdown-export';

const NotionIcon = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M4.459 4.208c.746.606 1.026.56 2.428.466l13.215-.793c.28 0 .047-.28-.046-.326L17.86 1.55c-.42-.326-.98-.7-2.053-.606L3.107 1.97c-.466.046-.56.326-.373.513l1.725 1.725zm.84 3.73v13.57c0 .746.42 1.026 1.213.98l13.495-.793c.793-.047.886-.606.886-1.166V7.054c0-.56-.28-.84-.746-.793l-14.1 1.026c-.513.047-.748.28-.748.651zm12.368 1.4c.093.42 0 .84-.42.886l-.7.14v8.396c-.466.28-.933.42-1.353.42-.7 0-.933-.233-1.493-.933l-4.293-6.577v6.623l1.4.327c.093.42 0 .84-.42.886l-3.266.187c-.093-.42 0-.84.42-.886l.84-.187V9.76l-1.073-.14c-.093-.42 0-.84.42-.886l3.406-.233 4.48 6.717V9.434l-1.073-.14c-.094-.42 0-.84.42-.886l3.266-.187z" />
  </svg>
);

const ObsidianIcon = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5" />
  </svg>
);

const DESTINATION_META: Record<ExportDestination, { label: string; hint: string; icon: ReactNode }> = {
  notion: { label: 'Notion', hint: 'Pages in your workspace', icon: <NotionIcon /> },
  obsidian: { label: 'Obsidian', hint: 'Notes in your vault', icon: <ObsidianIcon /> },
  pdf: { label: 'PDF', hint: '.pdf document', icon: <FileDown size={15} aria-hidden="true" /> },
  word: { label: 'Word', hint: '.docx document', icon: <FilePen size={15} aria-hidden="true" /> },
  markdown: { label: 'Markdown', hint: '.md files', icon: <FileText size={15} aria-hidden="true" /> },
  txt: { label: 'Text', hint: '.txt files', icon: <FileType2 size={15} aria-hidden="true" /> },
};


const isDestination = (value: string | undefined): value is ExportDestination =>
  Boolean(value) && (EXPORT_DESTINATIONS as readonly string[]).includes(value!);

/**
 * Export dialog: pick a destination, what to export and the item name. Every
 * export lands in `Noetix/<YouTube | Web Pages>/<name>/…`.
 */
export function ExportDialog({ data, initialScope, initialDestination, initialName, apiBase, contentId, userId, onClose, onExported }: {
  data: ExportData;
  initialScope: ExportScope;
  initialDestination?: ExportDestination;
  initialName?: string;
  apiBase: string;
  contentId: string | null;
  userId: string;
  onClose: () => void;
  onExported: (result: ExportResult) => void;
}) {
  const kinds = availableKinds(data.source);
  const firstAvailable = (['all', ...kinds] as ExportScope[]).find((scope) => scope === 'all' ? kinds.some((kind) => hasContent(data, kind)) : hasContent(data, scope));
  // The destination is a per-export choice made right here, so there is no
  // stored default to honour.
  const [destination, setDestination] = useState<ExportDestination>(initialDestination ?? 'markdown');
  const [scope, setScope] = useState<ExportScope>(() => {
    const allowed = initialScope === 'all' ? kinds.some((kind) => hasContent(data, kind)) : kinds.includes(initialScope) && hasContent(data, initialScope);
    return allowed ? initialScope : firstAvailable ?? initialScope;
  });
  const [name, setName] = useState(initialName ?? defaultExportName(data));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notionStatus, setNotionStatus] = useState<'unknown' | 'ready' | 'not_connected'>('unknown');
  const [entitlements, setEntitlements] = useState<Entitlements | null>(null);
  const [lockedNote, setLockedNote] = useState<ExportDestination | null>(null);
  const [errorCause, setErrorCause] = useState<unknown>(null);

  useEffect(() => {
    void fetchEntitlements(apiBase).then(setEntitlements).catch(() => undefined);
  }, [apiBase, userId]);

  // Notion and Obsidian share one allowance; PDF, Word, Markdown and text are always included.
  const lockedPlan = (option: ExportDestination) => {
    if ((option !== 'obsidian' && option !== 'notion') || !entitlements) return undefined;
    const quota = entitlements.quotas.find((entry) => entry.key === 'exports');
    if (!quota || quota.included) return undefined;
    return quota.required_plan?.name ?? 'a paid plan';
  };

  // Opened straight onto a destination the plan does not include: fall back and say why.
  useEffect(() => {
    if (lockedPlan(destination)) {
      setLockedNote(destination);
      setDestination('markdown');
    }
  }, [entitlements]);
  const [waitingForNotion, setWaitingForNotion] = useState(false);
  const nameId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);

  const plan = useMemo(() => buildExportPlan({ data, name, scope, destination }), [data, name, scope, destination]);

  // Get the PDF writer and its fonts ready while the user is still choosing.
  useEffect(() => {
    if (destination === 'pdf') void import('../services/pdf-export').then((module) => module.preparePdfExport()).catch(() => undefined);
  }, [destination]);
  const preview = exportPathPreview(data.source, plan.name, scope);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape' && !busy) onClose(); };
    document.addEventListener('keydown', onKeyDown);
    dialogRef.current?.querySelector<HTMLInputElement>('input')?.focus();
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [busy, onClose]);

  const checkNotionStatus = useCallback((force = false) => {
    if (!userId) return;
    void fetchNotionConnection(apiBase, userId, force).then((notion) => {
      setNotionStatus(!notion.connected ? 'not_connected' : 'ready');
    }).catch(() => undefined);
  }, [apiBase, userId]);

  // Check Notion status when the destination switches to Notion.
  useEffect(() => {
    if (destination !== 'notion' || !userId) return;
    checkNotionStatus();
  }, [destination, userId, checkNotionStatus]);

  // React immediately when the website finishes connecting Notion (via runtime message or storage snapshot),
  // plus keep a fallback poll.
  useEffect(() => {
    if (!userId || destination !== 'notion') return;
    const onMessage = (message: unknown) => {
      if (!message || typeof message !== 'object') return;
      const msg = message as { type?: string; userId?: string; notion?: { connected?: boolean; workspace_name?: string } };
      if (msg.type === 'NOETIX_NOTION_STATUS_CHANGED' && msg.userId === userId && msg.notion) {
        const connected = Boolean(msg.notion.connected);
        syncNotionConnectionCache(userId, { connected, workspace_name: msg.notion.workspace_name });
        setNotionStatus(connected ? 'ready' : 'not_connected');
      }
    };
    chrome.runtime.onMessage.addListener(onMessage);
    const unsubscribeStorage = subscribeToNotionConnection(userId, (notion) => {
      setNotionStatus(notion.connected ? 'ready' : 'not_connected');
    });
    return () => {
      chrome.runtime.onMessage.removeListener(onMessage);
      unsubscribeStorage();
    };
  }, [userId, destination]);

  useEffect(() => {
    if (!waitingForNotion) return;
    const interval = setInterval(() => checkNotionStatus(true), 3000);
    return () => clearInterval(interval);
  }, [waitingForNotion, checkNotionStatus]);

  // Auto-export once Notion becomes ready while we were waiting for connection.
  useEffect(() => {
    if (!waitingForNotion || notionStatus !== 'ready') return;
    setWaitingForNotion(false);
    doExport();
  }, [waitingForNotion, notionStatus]);

  const notionBlocked = destination === 'notion' && notionStatus === 'not_connected';
  const nothingToExport = plan.documents.length === 0;

  function doExport() {
    if (busy || nothingToExport) return;
    const gesture = beginExportGesture(destination);
    setBusy(true);
    setError('');
    setErrorCause(null);
    void runExport(plan, { apiBase, contentId, gesture })
      .then((result) => { onExported(result); onClose(); })
      .catch((cause: unknown) => { setError(errorMessage(cause, 'Could not export this content.')); setErrorCause(cause); })
      .finally(() => setBusy(false));
  }

  function submit() {
    if (busy || nothingToExport) return;
    if (notionBlocked) {
      // Opens Notion OAuth directly and returns to this tab once connected.
      // Save the export intent so if the panel swaps views during the tab jump, returning reopens Notion export ready to go.
      setError('');
      setErrorCause(null);
      void savePendingExport({ destination: 'notion', scope, name: plan.name, url: data.url })
        .catch(() => undefined)
        .then(() => openNotionConnect())
        .then(() => setWaitingForNotion(true))
        .catch((cause: unknown) => setError(errorMessage(cause, `Could not open ${integrationsUrl}.`)));
      return;
    }
    doExport();
  }

  const scopes: ExportScope[] = [...kinds, 'all'];
  return (
    <div className="export-dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
      <div className="export-dialog" role="dialog" aria-modal="true" aria-labelledby={`${nameId}-title`} ref={dialogRef}>
        <div className="export-dialog-header">
          <div>
            <span className="export-dialog-kicker">{{ youtube: 'YOUTUBE', webpage: 'WEB PAGE', pdf: 'PDF' }[data.source]}</span>
            <h2 id={`${nameId}-title`}>Export</h2>
          </div>
          <button type="button" className="settings-close-button" onClick={onClose} disabled={busy} aria-label="Close export">
            <X size={16} />
          </button>
        </div>

        <div className="export-dialog-body">
          <fieldset className="export-field">
            <legend>Destination</legend>
            <div className="export-destinations">
              {EXPORT_DESTINATIONS.map((option) => (
                <button
                  key={option}
                  type="button"
                  className={`export-destination${destination === option ? ' is-selected' : ''} is-${option}`}
                  aria-pressed={destination === option}
                  aria-disabled={lockedPlan(option) ? true : undefined}
                  onClick={() => {
                    if (lockedPlan(option)) { setLockedNote(option); return; }
                    setLockedNote(null);
                    setDestination(option);
                  }}
                  disabled={busy}
                >
                  <span className="export-destination-icon">{DESTINATION_META[option].icon}</span>
                  <span className="export-destination-text">
                    <strong>{DESTINATION_META[option].label}</strong>
                    <small>{DESTINATION_META[option].hint}</small>
                  </span>
                  {lockedPlan(option) && <span className="export-destination-lock"><Lock size={10} aria-hidden="true" />{lockedPlan(option)}</span>}
                </button>
              ))}
            </div>
            {lockedNote && lockedPlan(lockedNote) && (
              <p className="settings-notice upgrade export-lock-note" role="status">
                {DESTINATION_META[lockedNote].label} export is included in {lockedPlan(lockedNote)} and above.{' '}
                <a href={`${noetixWebBase}/pricing`} target="_blank" rel="noreferrer">See plans</a>
              </p>
            )}
          </fieldset>

          <fieldset className="export-field">
            <legend>What to export</legend>
            <div className="export-scopes">
              {scopes.map((option) => {
                const available = option === 'all' ? kinds.some((kind) => hasContent(data, kind)) : hasContent(data, option);
                return (
                  <button
                    key={option}
                    type="button"
                    className={`export-scope${scope === option ? ' is-selected' : ''}`}
                    aria-pressed={scope === option}
                    disabled={!available || busy}
                    title={available ? undefined : 'Nothing to export yet'}
                    onClick={() => setScope(option)}
                  >
                    {option === 'all' ? <><Layers size={13} aria-hidden="true" />Everything</> : KIND_TITLE[option]}
                  </button>
                );
              })}
            </div>
            {scope === 'all' && destination === 'obsidian' && <p className="export-help">Obsidian receives one combined note with every section.</p>}
            {scope === 'all' && (destination === 'pdf' || destination === 'word') && <p className="export-help">One document, each section starting on a new page.</p>}
          </fieldset>

          <div className="export-field">
            <label htmlFor={nameId}>{{ youtube: 'Video name', webpage: 'Page name', pdf: 'Document name' }[data.source]}</label>
            <input
              id={nameId}
              className="export-name-input"
              dir="auto"
              value={name}
              maxLength={160}
              disabled={busy}
              onChange={(event) => setName(event.target.value)}
              onKeyDown={(event) => { if (event.key === 'Enter') submit(); }}
            />
            <div className="export-path" title={preview}>
              <FolderOpen size={13} aria-hidden="true" />
              <span dir="auto">{preview}</span>
            </div>
            <p className="export-help">Exporting again with the same name replaces the previous export.</p>
          </div>

          {notionBlocked && !waitingForNotion && (
            <p className="export-warning" role="status">
              {notionStatus === 'not_connected'
                ? 'Notion is not connected yet. Click the button below to connect it.'
                : 'Choose a default Notion page after connecting. Noetix creates its folders inside that page.'}
            </p>
          )}
          {waitingForNotion && (
            <p className="export-warning" role="status">
              <span className="button-spinner" /> Waiting for Notion connection… Complete the setup in the page that opened, then come back here.
            </p>
          )}
          {error && <p className="export-error" role="alert">{error}</p>}
          {error && <UpgradeNotice error={errorCause} />}
          <UpgradeDialog error={errorCause} />
        </div>

        <div className="export-dialog-footer">
          <button type="button" className="export-cancel" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="export-submit" onClick={submit} disabled={busy || nothingToExport}>
            {busy ? <><span className="button-spinner" />Exporting…</>
              : waitingForNotion ? <><span className="button-spinner" />Waiting for Notion…</>
              : notionBlocked ? <><ExternalLink size={13} />Connect Notion</>
              : `Export to ${DESTINATION_META[destination].label}`}
          </button>
        </div>
      </div>
    </div>
  );
}
