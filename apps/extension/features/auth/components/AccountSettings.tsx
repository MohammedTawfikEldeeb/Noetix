import { useEffect, useState } from 'react';
import { Bot, Check, ExternalLink, Languages, LogOut, Settings2, X } from 'lucide-react';
import { supabase } from '../services/auth.service';
import { noetixWebBase, openNotionConnect } from '../services/web-app';
import { rememberUserSignOut } from '../session/auth-handoff';
import { UsageMeter } from '../../models/components/UsageMeter';
import { ModelSelect } from '../../models/components/ModelSelect';
import { useModelPicker } from '../../models/hooks/useModelPicker';
import { fetchTrial } from '../../models/services/models.service';
import { daysText } from '../../models/utils/trial';
import {
  fetchNotionConnection,
  fetchPreferences,
  getCachedNotionSync,
  subscribeToNotionConnection,
  updatePreferences,
} from '../../preferences/services/preferences.service';
import { LanguageSelect } from '../../preferences/components/LanguageSelect';
import { OUTPUT_LANGUAGES } from '../../preferences/services/preferences.storage';
import type { OutputLanguage } from '../../preferences/types/preferences.types';

type NotionState = {
  connected: boolean;
  workspace_name?: string;
};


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
  const initialNotion = userId ? getCachedNotionSync(userId) : null;

  const [notion, setNotion] = useState<NotionState>(() => ({
    connected: Boolean(initialNotion?.connected),
    workspace_name: initialNotion?.workspace_name || undefined,
  }));
  const [outputLanguage, setOutputLanguage] = useState(initialOutputLanguage);
  const [languageSaving, setLanguageSaving] = useState(false);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { catalog, entitlements, selected: aiModel, error: modelError, locked: lockedModel, choose, showLocked } = useModelPicker(apiBase, userId);
  const onTrial = entitlements?.plan.id === 'trial';
  const trialCredits = entitlements?.quotas.find((quota) => quota.key === 'premium_credits')?.limit ?? null;
  const [trialDaysLeft, setTrialDaysLeft] = useState<number | null>(null);

  useEffect(() => {
    if (!onTrial) {
      setTrialDaysLeft(null);
      return;
    }
    let live = true;
    void fetchTrial(apiBase).then((trial) => { if (live) setTrialDaysLeft(trial?.daysLeft ?? null); }).catch(() => undefined);
    return () => { live = false; };
  }, [apiBase, onTrial]);

  useEffect(() => {
    setOutputLanguage(initialOutputLanguage);
  }, [initialOutputLanguage]);

  useEffect(() => {
    if (!userId) return;
    void fetchPreferences(apiBase, userId).then((preferences) => {
      if (preferences.language) setOutputLanguage(preferences.language);
    }).catch(() => undefined);
    void fetchNotionConnection(apiBase, userId).then((notionInfo) => {
      setNotion({ connected: Boolean(notionInfo.connected), workspace_name: notionInfo.workspace_name || undefined });
    }).catch(() => undefined);
    return subscribeToNotionConnection(userId, (notionInfo) => {
      setNotion({ connected: Boolean(notionInfo.connected), workspace_name: notionInfo.workspace_name || undefined });
    });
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
      setSavedMessage('Output language updated.');
      setTimeout(() => setSavedMessage(null), 2500);
    } catch (err) {
      setOutputLanguage(previous);
      setError(err instanceof Error ? err.message : 'Could not update language.');
    } finally {
      setLanguageSaving(false);
    }
  }

  async function handleModelSelect(value: string) {
    setError(null);
    if (await choose(value)) {
      setSavedMessage('AI model updated.');
      setTimeout(() => setSavedMessage(null), 2500);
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
        {(error || modelError) && <p className="settings-notice error">{error || modelError}</p>}

        {catalog && catalog.models.length > 0 && (
          <section className="settings-section">
            <div className="section-title-group">
              <Bot size={15} />
              <h3>AI Model</h3>
              <span className="plan-pill">
                {entitlements?.plan.name ?? catalog.plan.name}
                {trialDaysLeft ? ` · ${daysText(trialDaysLeft)} left` : ''}
              </span>
            </div>
            <p className="section-description">
              Choose the model behind summaries, chat and notes. The advanced and deep models spend your premium credits.
            </p>
            {onTrial && (
              <p className="section-description">
                Your Pro trial includes the advanced models{trialCredits ? ` and ${trialCredits.toLocaleString('en-US')} premium credits` : ''}. When it ends you move to the Free plan, with no charge.{' '}
                <a href={`${noetixWebBase}/pricing`} target="_blank" rel="noreferrer">See plans</a>
              </p>
            )}
            <div className="language-selector-wrap">
              <ModelSelect
                catalog={catalog}
                value={aiModel}
                onChange={(value) => void handleModelSelect(value)}
                onLockedChoose={showLocked}
              />
            </div>
            {lockedModel && (
              <p className="settings-notice upgrade" role="status">
                {lockedModel.name} {lockedModel.plan ? `is included in the ${lockedModel.plan} plan.` : 'is not included in your plan.'}{' '}
                <a href={`${noetixWebBase}/pricing`} target="_blank" rel="noreferrer">See plans</a>
              </p>
            )}
            {entitlements && <UsageMeter entitlements={entitlements} canUpgrade={catalog.models.some((model) => model.locked)} />}
          </section>
        )}

        <section className="settings-section">
          <div className="section-title-group">
            <Languages size={15} />
            <h3>Output Language</h3>
          </div>
          <p className="section-description">
            Choose the preferred language for video transcripts (when available), summaries, notes, and chat.
          </p>
          <div className="language-selector-wrap">
            <LanguageSelect value={outputLanguage} disabled={languageSaving} onChange={(code) => void handleLanguageSelect(code)} />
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
              <button
                type="button"
                onClick={() => void openNotionConnect()}
                className="connect-external-link"
              >
                <span>Connect Notion</span>
                <ExternalLink size={13} />
              </button>
            </div>
          )}
        </section>

        <section className="settings-section logout-section">
          <button
            type="button"
            className="settings-logout-button"
            onClick={async () => {
              // Global, so the website is signed out too, even if it holds a separate session.
              // If the server cannot be reached, this browser's extension still signs out.
              await rememberUserSignOut();
              const { error } = await supabase.auth.signOut({ scope: 'global' });
              if (error) await supabase.auth.signOut({ scope: 'local' });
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
