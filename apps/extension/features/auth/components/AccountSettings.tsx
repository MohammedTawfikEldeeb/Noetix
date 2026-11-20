import { useEffect, useState } from 'react';
import { Check, Download, ExternalLink, Languages, LogOut, Settings2, X } from 'lucide-react';
import { supabase } from '../services/auth.service';
import {
  getAuthMeProfile,
  getCachedProfileSync,
  updatePreferences,
} from '../../preferences/services/preferences.service';
import { LanguageSelect } from '../../preferences/components/LanguageSelect';
import { OUTPUT_LANGUAGES } from '../../preferences/services/preferences.storage';
import type { OutputLanguage } from '../../preferences/types/preferences.types';
import { EXPORT_DESTINATIONS, type ExportDestination } from '../../exports/services/markdown-export';

const DESTINATION_LABELS: Record<ExportDestination, string> = {
  notion: 'Notion',
  obsidian: 'Obsidian',
  markdown: 'Markdown',
  txt: 'Text',
};

type NotionState = {
  connected: boolean;
  workspace_name?: string;
};

const webAppUrl = ((import.meta.env.VITE_NOETIX_WEB_URL as string | undefined) || 'https://noetix.app').replace(/\/$/, '');

async function readError(response: Response) {
  const body = (await response.json().catch(() => null)) as { detail?: string } | null;
  return body?.detail || `Request failed (${response.status}).`;
}

export function AccountSettings({
  apiBase,
  userId,
  initialOutputLanguage,
  onClose,
  onOutputLanguageChange,
}: {
  apiBase: string;
  userId?: string;
  initialOutputLanguage: string;
  onClose: () => void;
  onOutputLanguageChange: (language: string) => void;
}) {
  const cachedProfile = userId ? getCachedProfileSync(userId) : null;
  const initialNotion = cachedProfile?.integrations?.notion;

  const [notion, setNotion] = useState<NotionState>(() => ({
    connected: Boolean(initialNotion?.connected),
    workspace_name: initialNotion?.workspace_name || undefined,
  }));
  const [outputLanguage, setOutputLanguage] = useState(initialOutputLanguage);
  const [languageSaving, setLanguageSaving] = useState(false);
  const [exportFormat, setExportFormat] = useState<ExportDestination>(
    () => (cachedProfile?.preferences?.default_export_format as ExportDestination) || 'markdown',
  );
  const [exportSaving, setExportSaving] = useState(false);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setOutputLanguage(initialOutputLanguage);
  }, [initialOutputLanguage]);

  useEffect(() => {
    if (!userId) return;
    void getAuthMeProfile(apiBase, userId).then((profile) => {
      const notionInfo = profile.integrations?.notion;
      if (notionInfo) {
        setNotion({
          connected: Boolean(notionInfo.connected),
          workspace_name: notionInfo.workspace_name || undefined,
        });
      }
      if (profile.preferences?.language) {
        setOutputLanguage(profile.preferences.language);
      }
      if (profile.preferences?.default_export_format) {
        setExportFormat(profile.preferences.default_export_format as ExportDestination);
      }
    }).catch(() => undefined);
  }, [apiBase, userId]);

  async function handleLanguageSelect(code: string) {
    const previous = outputLanguage;
    if (!OUTPUT_LANGUAGES.includes(code as OutputLanguage)) return;
    setOutputLanguage(code);
    setLanguageSaving(true);
    setError(null);
    try {
      // Persist to the backend first; the preference service rolls back on failure.
      if (userId) await updatePreferences(apiBase, userId, { language: code as OutputLanguage });
      onOutputLanguageChange(code);
      setSavedMessage('Summary language updated.');
      setTimeout(() => setSavedMessage(null), 2500);
    } catch (err) {
      setOutputLanguage(previous);
      setError(err instanceof Error ? err.message : 'Could not update language.');
    } finally {
      setLanguageSaving(false);
    }
  }

  async function handleExportFormatChange(dest: ExportDestination) {
    const previous = exportFormat;
    setExportFormat(dest);
    setExportSaving(true);
    setError(null);
    try {
      if (userId) await updatePreferences(apiBase, userId, { default_export_format: dest });
      setSavedMessage('Default export destination updated.');
      setTimeout(() => setSavedMessage(null), 2500);
    } catch (err) {
      setExportFormat(previous);
      setError(err instanceof Error ? err.message : 'Could not update export destination.');
    } finally {
      setExportSaving(false);
    }
  }

  return (
    <div className="account-settings-drawer" role="dialog" aria-modal="true" aria-label="Account Settings">
      <div className="settings-header">
        <div className="settings-title-group">
          <Settings2 size={16} />
          <h2>Settings</h2>
        </div>
        <button type="button" className="settings-close-button" onClick={onClose} aria-label="Close settings">
          <X size={16} />
        </button>
      </div>

      <div className="settings-body">
        {savedMessage && <p className="settings-notice success">{savedMessage}</p>}
        {error && <p className="settings-notice error">{error}</p>}

        <section className="settings-section">
          <div className="section-title-group">
            <Languages size={15} />
            <h3>Summary & Chat Language</h3>
          </div>
          <p className="section-description">
            Choose what language summaries and assistant answers are generated in.
          </p>
          <div className="language-selector-wrap">
            <LanguageSelect value={outputLanguage} disabled={languageSaving} onChange={(code) => void handleLanguageSelect(code)} />
          </div>
        </section>

        <section className="settings-section">
          <div className="section-title-group">
            <Download size={15} />
            <h3>Default Export Destination</h3>
          </div>
          <p className="section-description">
            Where exports go by default. You can always change this in the export dialog.
          </p>
          <div className="export-format-options">
            {EXPORT_DESTINATIONS.map((dest) => (
              <button
                key={dest}
                type="button"
                className={`export-format-option${exportFormat === dest ? ' is-selected' : ''}`}
                disabled={exportSaving}
                onClick={() => void handleExportFormatChange(dest)}
              >
                {DESTINATION_LABELS[dest]}
              </button>
            ))}
          </div>
        </section>

        <section className="settings-section">
          <div className="section-title-group">
            <span className="notion-icon-glyph">N</span>
            <h3>Notion Integration</h3>
          </div>
          <p className="section-description">
            Sync video notes and summaries directly to your Notion workspace.
          </p>

          {notion.connected ? (
            <div className="notion-connected-card">
              <div className="notion-connected-header">
                <span className="status-badge connected">
                  <Check size={12} /> Connected
                </span>
                {notion.workspace_name && (
                  <span className="workspace-name">{notion.workspace_name}</span>
                )}
              </div>
              <p className="section-description" style={{ marginTop: 4 }}>
                Exports land in a "Noetix" page in your workspace, created automatically.
              </p>
            </div>
          ) : (
            <div className="notion-connect-prompt">
              <p>Connect your Notion account in the web app to export notes and summaries.</p>
              <a
                href={`${webAppUrl}/settings?tab=integrations`}
                target="_blank"
                rel="noreferrer"
                className="connect-external-link"
              >
                <span>Connect Notion</span>
                <ExternalLink size={13} />
              </a>
            </div>
          )}
        </section>

        <section className="settings-section logout-section">
          <button
            type="button"
            className="settings-logout-button"
            onClick={async () => {
              await supabase.auth.signOut({ scope: 'local' });
              onClose();
            }}
          >
            <LogOut size={14} />
            <span>Sign Out</span>
          </button>
        </section>
      </div>
    </div>
  );
}
