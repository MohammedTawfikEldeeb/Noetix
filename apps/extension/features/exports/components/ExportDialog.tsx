import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  exportToNotion,
  getNotion,
  trackObsidianExport,
  type ExportScope,
  type Highlight,
  type ItemDetail,
  type Note,
  type Segment,
} from '../../../shared/api/api';
import { t } from '../../../shared/i18n';
import { IconCheck, IconDownload, IconExternal, IconHighlight, IconPen, IconSummary, IconText } from '../../../shared/ui/icons';
import { ErrorNote, Modal, toast } from '../../../shared/ui/ui';
import { openExternalUrl } from '../../../shared/utils/web-links';
import { startNotionConnect } from '../../auth/services/notion-connect';
import { availableKinds, buildExportPlan, defaultExportName, hasContent, KIND_TITLE, type ExportData } from '../services/export-plan';
import { beginExportGesture, openInObsidian } from '../services/export.service';
import type { ExportDestination, ExportKind } from '../services/markdown-export';

const MARKS: Record<ExportDestination, ReactNode> = {
  pdf: (
    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
      <path d="M6 2h8l5 5v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z" fill="#fff" stroke="#e5484d" strokeWidth="1.6" />
      <path d="M14 2v5h5" fill="none" stroke="#e5484d" strokeWidth="1.6" />
      <rect x="3" y="12" width="13" height="7" rx="1.6" fill="#e5484d" />
      <text x="9.5" y="17.6" textAnchor="middle" fontSize="5.4" fontWeight="800" fill="#fff" fontFamily="Inter, sans-serif">
        {t('PDF')}
      </text>
    </svg>
  ),
  word: (
    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
      <path d="M8 2h10l4 4v14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z" fill="#dbe8ff" />
      <rect x="2" y="6" width="13" height="12" rx="2" fill="#185abd" />
      <path d="M4.6 9l1.3 6 1.6-4.4L9.1 15l1.3-6" fill="none" stroke="#fff" strokeWidth="1.4" strokeLinejoin="round" strokeLinecap="round" />
      <path d="M17 9h3M17 12h3M17 15h3" stroke="#185abd" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  ),
  markdown: (
    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
      <rect x="1.5" y="5" width="21" height="14" rx="3" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <path d="M5 15.5v-7l2.5 3 2.5-3v7M15.5 8.5v6.5M13 12.8l2.5 2.6 2.5-2.6" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  notion: (
    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
      <rect x="2.5" y="2.5" width="19" height="19" rx="3.5" fill="#fff" stroke="#111" strokeWidth="1.6" />
      <path d="M8 17V7.5l8 9V7" fill="none" stroke="#111" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  obsidian: (
    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
      <defs>
        <linearGradient id="obs-ext" x1="5" y1="2" x2="19" y2="22" gradientUnits="userSpaceOnUse">
          <stop stopColor="#a88bfa" />
          <stop offset="1" stopColor="#6c31e3" />
        </linearGradient>
      </defs>
      <path
        d="M9.2 1.8 4.6 9.4c-.4.7-.4 1.5 0 2.2l3.9 8.6c.4.9 1.4 1.4 2.4 1.2l6-1.3c.9-.2 1.6-1 1.7-1.9l.8-7.2c.1-.6-.1-1.2-.5-1.7l-6.4-7.6c-.8-.9-2.4-.8-3.3.1z"
        fill="url(#obs-ext)"
      />
      <path
        d="M10.5 3.5 8 11l3 9M10.5 3.5l5 6.5-4.5 10"
        fill="none"
        stroke="#fff"
        strokeOpacity=".45"
        strokeWidth="1"
        strokeLinejoin="round"
      />
    </svg>
  ),
  txt: null,
};

const getDestinations = (): { id: ExportDestination; label: string; hint: string }[] => [
  { id: 'pdf', label: 'PDF', hint: t('Ready to print or share') },
  { id: 'word', label: 'Word', hint: t('A .docx you can edit') },
  { id: 'markdown', label: 'Markdown', hint: t('Plain .md files') },
  { id: 'notion', label: 'Notion', hint: t('Pages in your workspace') },
  { id: 'obsidian', label: 'Obsidian', hint: t('A note in your vault') },
];

const KIND_ICON: Record<ExportKind, ReactNode> = {
  summary: <IconSummary size={16} />,
  transcript: <IconText size={16} />,
  highlights: <IconHighlight size={16} />,
  notes: <IconPen size={16} />,
};

function downloadBlob(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

const flat = (path: string) => {
  const [folder, file] = path.split('/').slice(-2) as [string, string];
  return file.replace(/\.[^.]+$/, '') === folder ? file : `${folder} - ${file}`;
};

export function ExportDialog(p: {
  item: ItemDetail;
  title: string;
  summary: string;
  notes: Note[];
  highlights: Highlight[];
  transcript?: Segment[];
  onClose: () => void;
}) {
  const source = p.item.source_type === 'pdf' ? 'pdf' : p.item.source_type === 'youtube' ? 'youtube' : 'webpage';
  const data: ExportData = useMemo(
    () => ({
      source,
      url: p.item.url,
      title: p.title || p.item.title,
      summary: p.summary,
      transcript: p.transcript ?? [],
      notes: p.notes.map((n) => ({
        ...n,
        created_at: n.created_at ?? '',
      })),
      highlights: p.highlights,
      selectionSummaries: p.item.selection_summaries ?? [],
    }),
    [source, p.item.url, p.item.title, p.item.selection_summaries, p.title, p.summary, p.transcript, p.notes, p.highlights],
  );
  const kinds = availableKinds(source);
  const [scope, setScope] = useState<ExportScope>('all');
  const [dest, setDest] = useState<ExportDestination>('pdf');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [notionLinked, setNotionLinked] = useState<boolean | null>(null);
  const [linking, setLinking] = useState(false);
  const stopLinking = useRef<(() => void) | null>(null);
  const [done, setDone] = useState<{ dest: 'notion' | 'obsidian'; name: string; url?: string } | null>(null);

  useEffect(() => {
    if (dest !== 'notion' || notionLinked !== null) return;
    getNotion()
      .then((n) => setNotionLinked(n.connected))
      .catch(() => setNotionLinked(false));
  }, [dest, notionLinked]);

  useEffect(() => () => stopLinking.current?.(), []);

  const count: Record<ExportKind, string> = {
    summary: p.summary.trim() ? t('Ready') : t('Not written yet'),
    transcript: data.transcript.length ? t('{n} lines', { n: data.transcript.length }) : t('None'),
    highlights: p.highlights.length
      ? p.highlights.length === 1
        ? t('1 highlight')
        : t('{n} highlights', { n: p.highlights.length })
      : t('None yet'),
    notes: p.notes.length ? (p.notes.length === 1 ? t('1 note') : t('{n} notes', { n: p.notes.length })) : t('None yet'),
  };
  const empty = scope === 'all' ? !kinds.some((k) => hasContent(data, k)) : !hasContent(data, scope as ExportKind);
  const destinations = getDestinations();

  const run = async () => {
    const gesture = beginExportGesture(dest);
    setBusy(true);
    setError(null);
    try {
      const plan = buildExportPlan({ data, name: defaultExportName(data), scope, destination: dest });
      if (!plan.documents.length) throw new Error(t('There is nothing to export yet.'));
      if (dest === 'pdf' || dest === 'word') {
        const doc = plan.documents[0]!;
        const blob =
          dest === 'word'
            ? await (await import('../services/word-export')).wordDocumentBlob(doc)
            : await (await import('../services/pdf-export')).pdfDocumentBlob(doc);
        downloadBlob(flat(doc.path), blob);
        toast(t('Saved “{name}” to your Downloads.', { name: flat(doc.path) }));
        p.onClose();
      } else if (dest === 'markdown') {
        const permitted = (await gesture.downloadsPermission) ?? false;
        if (permitted && typeof chrome !== 'undefined' && chrome.downloads?.download) {
          for (const doc of plan.documents) {
            const url = URL.createObjectURL(new Blob([doc.content], { type: doc.mimeType }));
            try {
              await chrome.downloads.download({ url, filename: doc.path, conflictAction: 'overwrite', saveAs: false });
            } finally {
              window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
            }
          }
        } else {
          for (const doc of plan.documents) downloadBlob(flat(doc.path), new Blob([doc.content], { type: doc.mimeType }));
        }
        toast(
          plan.documents.length > 1
            ? t('Saved {n} Markdown files to your Downloads.', { n: plan.documents.length })
            : t('Saved 1 Markdown file to your Downloads.'),
        );
        p.onClose();
      } else if (dest === 'notion') {
        const r = await exportToNotion({
          contentId: p.item.id,
          name: plan.name,
          scope,
          documents: plan.documents.flatMap((d) => (d.kind === 'all' ? [] : [{ kind: d.kind, markdown: d.content }])),
        });
        setDone({ dest: 'notion', name: plan.name, url: r.page_url });
      } else {
        const doc = plan.documents[0]!;
        await trackObsidianExport(p.item.id, scope);
        await openInObsidian(doc.content, doc.path);
        setDone({ dest: 'obsidian', name: plan.name });
      }
    } catch (cause) {
      setError(cause);
    } finally {
      setBusy(false);
    }
  };

  const linkThenSend = () => {
    setError(null);
    setLinking(true);
    stopLinking.current?.();
    const handle = startNotionConnect({
      onConnected: () => {
        stopLinking.current = null;
        setLinking(false);
        setNotionLinked(true);
        void run();
      },
      onError: (cause) => {
        stopLinking.current = null;
        setLinking(false);
        setError(cause);
      },
      onCancel: () => {
        stopLinking.current = null;
        setLinking(false);
      },
    });
    stopLinking.current = handle.stop;
  };

  const needsLink = dest === 'notion' && notionLinked === false;

  return (
    <Modal title={t('Export')} onClose={p.onClose}>
      {done ? (
        <div className="export-done">
          <div className={`export-done-mark ${done.dest}`}>
            <span className="export-done-app">{MARKS[done.dest]}</span>
            <span className="export-done-check">
              <IconCheck size={14} />
            </span>
          </div>
          <h3>{done.dest === 'notion' ? t('Sent to Notion') : t('Opening Obsidian')}</h3>
          <p>
            {done.dest === 'notion'
              ? t('It’s now a page in your Notion workspace.')
              : t('Nothing opened? Your note is copied: paste it anywhere.')}
          </p>
          <div className="export-done-file" dir="auto">
            <span className="export-done-file-icon">{MARKS[done.dest]}</span>
            <span className="export-done-file-text">
              <b>{done.name}</b>
              <small>{done.dest === 'notion' ? t('Notion page') : t('Obsidian note')}</small>
            </span>
            {done.url && (
              <button
                type="button"
                className="icon-btn"
                onClick={() => openExternalUrl(done.url!)}
                aria-label={t('Open in Notion')}
                title={t('Open in Notion')}
              >
                <IconExternal size={15} />
              </button>
            )}
          </div>
          <div className="export-done-actions">
            {done.url && (
              <button type="button" className="btn primary" onClick={() => openExternalUrl(done.url!)}>
                <IconExternal size={15} />
                {t('Open in Notion')}
              </button>
            )}
            <button type="button" className="btn" onClick={p.onClose}>
              {t('Done')}
            </button>
          </div>
        </div>
      ) : (
        <div className="stack" style={{ gap: 18 }}>
          <p className="export-sub" dir="auto">
            {p.title || p.item.title}
          </p>
          <div>
            <div className="field-label">{t('What to export')}</div>
            <div className="export-kinds">
              <button
                type="button"
                className={`export-kind all${scope === 'all' ? ' on' : ''}`}
                onClick={() => setScope('all')}
                aria-pressed={scope === 'all'}
              >
                <span className="ek-icon">
                  <IconCheck size={16} />
                </span>
                <b>{t('Everything')}</b>
                <small>{t('One document')}</small>
              </button>
              {kinds.map((k) => {
                const has = hasContent(data, k);
                return (
                  <button
                    key={k}
                    type="button"
                    className={`export-kind${scope === k ? ' on' : ''}`}
                    onClick={() => setScope(k)}
                    disabled={!has}
                    aria-pressed={scope === k}
                    title={has ? undefined : t('Nothing to export here yet')}
                  >
                    <span className="ek-icon">{KIND_ICON[k]}</span>
                    <b>{t(KIND_TITLE[k])}</b>
                    <small>{count[k]}</small>
                  </button>
                );
              })}
            </div>
          </div>
          <div>
            <div className="field-label">{t('Where')}</div>
            <div className="export-dests">
              {destinations.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  className={`export-dest${dest === d.id ? ' on' : ''}`}
                  onClick={() => setDest(d.id)}
                  aria-pressed={dest === d.id}
                >
                  <span className={`ed-mark ${d.id}`}>{MARKS[d.id]}</span>
                  <span className="ed-text">
                    <b>{d.label}</b>
                    <span>{d.hint}</span>
                  </span>
                  {dest === d.id && (
                    <span className="ed-check">
                      <IconCheck size={12} />
                    </span>
                  )}
                </button>
              ))}
            </div>
          </div>
          <ErrorNote error={error} />
          <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="btn" onClick={p.onClose}>
              {t('Cancel')}
            </button>
            {needsLink ? (
              <button type="button" className="btn primary" onClick={linkThenSend} disabled={linking || busy || empty}>
                {linking || busy ? <span className="spinner" /> : MARKS.notion}
                {linking ? t('Waiting for Notion…') : t('Connect Notion and send')}
              </button>
            ) : (
              <button type="button" className="btn primary" onClick={() => void run()} disabled={busy || empty}>
                {busy ? <span className="spinner" /> : <IconDownload size={16} />}
                {dest === 'notion'
                  ? t('Send to Notion')
                  : dest === 'obsidian'
                    ? t('Open in Obsidian')
                    : t('Download {format}', { format: destinations.find((d) => d.id === dest)!.label })}
              </button>
            )}
          </div>
          {needsLink && (
            <p className="export-link-note">
              {linking
                ? t('Allow access in the Notion window. The export starts as soon as you are connected.')
                : t('Notion opens in a small window to ask for access, then the export goes out. You only do this once.')}
            </p>
          )}
        </div>
      )}
    </Modal>
  );
}
