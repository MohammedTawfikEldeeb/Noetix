import { useEffect, useState } from 'react';
import { Check, ExternalLink, Languages, LogOut, RefreshCw, Settings2, X } from 'lucide-react';
import { authenticatedFetch, supabase } from '../services/auth.service';
import {
  getAuthMeProfile,
  getCachedProfileSync,
  updateCachedNotionTarget,
  updatePreferences,
} from '../../preferences/services/preferences.service';
import { OUTPUT_LANGUAGES } from '../../preferences/services/preferences.storage';
import type { OutputLanguage } from '../../preferences/types/preferences.types';

type NotionState = {
  connected: boolean;
  workspace_name?: string;
  target_page_id?: string | null;
  target_page_name?: string | null;
};

type NotionPage = { id: string; title: string; url?: string };
const webAppUrl = ((import.meta.env.VITE_NOETIX_WEB_URL as string | undefined) || 'https://noetix.app').replace(/\/$/, '');

const outputLanguages = [
  { value: 'auto', label: 'Match the video' },
  { value: 'en', label: 'English' },
  { value: 'ar', label: 'العربية' },
  { value: 'es', label: 'Español' },
  { value: 'fr', label: 'Français' },
  { value: 'de', label: 'Deutsch' },
  { value: 'pt', label: 'Português' },
  { value: 'hi', label: 'हिन्दी' },
  { value: 'ja', label: '日本語' },
  { value: 'ko', label: '한국어' },
  { value: 'zh', label: '中文' },
];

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
    target_page_id: initialNotion?.target_page_id || null,
    target_page_name: initialNotion?.target_page_name || null,
  }));
  const [pages, setPages] = useState<NotionPage[]>(() => initialNotion?.pages || []);
  const [loading, setLoading] = useState(false);
  const [savingTarget, setSavingTarget] = useState(false);
  const [targetId, setTargetId] = useState<string>(initialNotion?.target_page_id || '');
  const [outputLanguage, setOutputLanguage] = useState(initialOutputLanguage);
  const [languageSaving, setLanguageSaving] = useState(false);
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
          target_page_id: notionInfo.target_page_id || null,
          target_page_name: notionInfo.target_page_name || null,
        });
        if (notionInfo.pages) setPages(notionInfo.pages);
        if (notionInfo.target_page_id) setTargetId(notionInfo.target_page_id);
      }
      if (profile.preferences?.language) {
        setOutputLanguage(profile.preferences.language);
      }
    }).catch(() => undefined);
  }, [apiBase, userId]);

  async function handleRefreshPages() {
    setLoading(true);
    setError(null);
    try {
      const response = await authenticatedFetch(apiBase, '/integrations/notion/pages');
      if (!response.ok) throw new Error(await readError(response));
      const data = (await response.json()) as { pages: NotionPage[] };
      setPages(data.pages);
      setSavedMessage('Pages refreshed.');
      setTimeout(() => setSavedMessage(null), 2500);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not refresh pages.');
    } finally {
      setLoading(false);
    }
  }

  async function handleSelectPage(pageId: string) {
    setTargetId(pageId);
    if (!pageId) return;
    const selectedPage = pages.find((page) => page.id === pageId);
    setSavingTarget(true);
    setError(null);
    try {
      const response = await authenticatedFetch(apiBase, '/integrations/notion/target', {
        method: 'PUT',
        body: JSON.stringify({
          target_page_id: pageId,
          target_page_name: selectedPage?.title || null,
        }),
      });
      if (!response.ok) throw new Error(await readError(response));
      setNotion((prev) => ({
        ...prev,
        target_page_id: pageId,
        target_page_name: selectedPage?.title || null,
      }));
      if (userId) {
        await updateCachedNotionTarget(userId, pageId, selectedPage?.title || '');
      }
      setSavedMessage('Target page saved.');
      setTimeout(() => setSavedMessage(null), 2500);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update target page.');
    } finally {
      setSavingTarget(false);
    }
  }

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
            <select
              className="settings-select"
              value={outputLanguage}
              onChange={(e) => void handleLanguageSelect(e.target.value)}
              disabled={languageSaving}
            >
              {outputLanguages.map((lang) => (
                <option key={lang.value} value={lang.value}>
                  {lang.label}
                </option>
              ))}
            </select>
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

              <div className="target-page-group">
                <label htmlFor="target-page-select" className="field-label">
                  Default Target Page
                </label>
                <div className="select-with-refresh">
                  <select
                    id="target-page-select"
                    className="settings-select"
                    value={targetId}
                    onChange={(e) => void handleSelectPage(e.target.value)}
                    disabled={savingTarget || loading}
                  >
                    <option value="">Select a Notion page…</option>
                    {pages.map((page) => (
                      <option key={page.id} value={page.id}>
                        {page.title}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="icon-action-button"
                    onClick={() => void handleRefreshPages()}
                    disabled={loading}
                    title="Refresh Notion pages"
                    aria-label="Refresh Notion pages"
                  >
                    <RefreshCw size={14} className={loading ? 'spinning' : ''} />
                  </button>
                </div>
              </div>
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
