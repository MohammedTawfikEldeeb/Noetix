import { useEffect, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronDown,
  Download,
  Folder,
  HardDrive,
  Languages,
  LogOut,
  RefreshCw,
  RotateCcw,
  Save,
  Shield,
  Sliders,
  Sparkles,
  Video,
  Zap,
} from 'lucide-react';
import { supabase } from './supabase';
import './preferences.css';

export type SummaryStyle = 'quick' | 'detailed' | 'transcript';
export type DefaultTab = 'summary' | 'transcript' | 'notes' | 'chat';
export type TagStyle = 'camelCase' | 'hyphenated' | 'spaced';

export interface UserPreferences {
  language: string;
  default_summary_type: SummaryStyle;
  default_export_format: string;
  auto_open_youtube: boolean;
  default_tab: DefaultTab;
  obsidian_vault_path: string;
  obsidian_timestamps: boolean;
  obsidian_metadata: boolean;
  obsidian_tag_style: TagStyle;
  ai_training_opt_out: boolean;
  telemetry_sharing: boolean;
}

export interface NotionConnectionInfo {
  connected: boolean;
  workspace_name?: string;
  target_page_id?: string;
  target_page_name?: string;
  pages?: NotionPageItem[];
}

export interface NotionPageItem {
  id: string;
  title: string;
  url: string;
}

const defaultPreferences: UserPreferences = {
  language: 'auto',
  default_summary_type: 'detailed',
  default_export_format: 'markdown',
  auto_open_youtube: true,
  default_tab: 'summary',
  obsidian_vault_path: 'Knowledge/Noetix-Sync',
  obsidian_timestamps: true,
  obsidian_metadata: true,
  obsidian_tag_style: 'hyphenated',
  ai_training_opt_out: true,
  telemetry_sharing: false,
};

const PREFERENCES_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes client-side cache TTL

export interface PreferencesCacheData {
  preferences: UserPreferences;
  notionInfo: NotionConnectionInfo;
  cachedAt: number;
}

function getPreferencesCacheKey(userId: string): string {
  return `noetix.cache.preferences.v1.${userId}`;
}

function readPreferencesCache(userId: string): PreferencesCacheData | null {
  try {
    const raw = localStorage.getItem(getPreferencesCacheKey(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PreferencesCacheData;
    if (parsed && typeof parsed.cachedAt === 'number' && parsed.preferences) {
      return parsed;
    }
  } catch {
    // Ignore JSON or storage errors
  }
  return null;
}

function writePreferencesCache(
  userId: string,
  preferences: UserPreferences,
  notionInfo: NotionConnectionInfo
) {
  try {
    const payload: PreferencesCacheData = {
      preferences,
      notionInfo,
      cachedAt: Date.now(),
    };
    localStorage.setItem(getPreferencesCacheKey(userId), JSON.stringify(payload));
  } catch {
    // Ignore storage quota or disabled errors
  }
}

function computeClientCacheSize(): string {
  try {
    let totalBytes = 0;
    let itemCount = 0;
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key) {
        const val = localStorage.getItem(key) || '';
        totalBytes += (key.length + val.length) * 2;
        itemCount++;
      }
    }
    if (totalBytes < 1024) return `${totalBytes} B across ${itemCount} items`;
    if (totalBytes < 1024 * 1024) return `${(totalBytes / 1024).toFixed(1)} KB across ${itemCount} items`;
    return `${(totalBytes / (1024 * 1024)).toFixed(1)} MB across ${itemCount} items`;
  } catch {
    return '0.0 KB (empty)';
  }
}

function getApiBase(): string {
  const envBase = (import.meta.env.VITE_NOETIX_API_BASE as string | undefined)?.trim();
  if (envBase) return envBase.replace(/\/$/, '');
  const host = typeof window !== 'undefined' && window.location.hostname === 'localhost' ? 'localhost' : '127.0.0.1';
  return `http://${host}:8000/api/v1`;
}

function getExtensionId(): string | undefined {
  if (typeof window === 'undefined') return undefined;
  const urlExtId = new URLSearchParams(window.location.search).get('extId');
  if (urlExtId) {
    try { localStorage.setItem('noetix_extension_id', urlExtId); } catch {}
    return urlExtId;
  }
  try {
    const saved = localStorage.getItem('noetix_extension_id');
    if (saved) return saved;
  } catch {}
  return import.meta.env.VITE_CHROME_EXTENSION_ID as string | undefined;
}

const languageOptions = [
  { value: 'auto', label: 'Auto-detect' },
  { value: 'en', label: 'English' },
  { value: 'ar', label: 'العربية' },
  { value: 'ar-SA', label: 'العربية السعودية' },
  { value: 'ar-EG', label: 'العربية المصرية' },
  { value: 'es', label: 'Español' },
  { value: 'fr', label: 'Français' },
  { value: 'de', label: 'Deutsch' },
  { value: 'pt', label: 'Português' },
  { value: 'hi', label: 'हिन्दी' },
  { value: 'ja', label: '日本語' },
  { value: 'ko', label: '한국어' },
  { value: 'zh', label: '中文' },
];

const summaryStyles: { id: SummaryStyle; title: string; description: string; badge: string; icon: typeof Zap }[] = [
  { id: 'quick', title: 'Concise Executive', description: 'High-level takeaways and core premise.', badge: 'Quick read', icon: Zap },
  { id: 'detailed', title: 'Deep Analytical', description: 'Comprehensive nuance, timestamps, arguments.', badge: 'Balanced', icon: Sparkles },
  { id: 'transcript', title: 'Transcript Breakdown', description: 'Chronological walkthrough by timestamp.', badge: 'Most detail', icon: Languages },
];

function AnimatedSelect({
  label,
  value,
  options,
  onChange,
  disabled = false,
}: {
  label: string;
  value: string;
  options: { value: string; label: string; description?: string }[];
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(Math.max(0, options.findIndex((opt) => opt.value === value)));
  const root = useRef<HTMLDivElement>(null);
  const selected = options.find((opt) => opt.value === value) || options[0];

  useEffect(() => {
    const dismiss = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', dismiss);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('mousedown', dismiss);
      document.removeEventListener('keydown', escape);
    };
  }, []);

  function choose(index: number) {
    const option = options[index];
    if (option) {
      onChange(option.value);
      setActiveIndex(index);
    }
    setOpen(false);
  }

  return (
    <div className={`animated-select${open ? ' is-open' : ''}`} ref={root}>
      <span className="sr-only" id={`${label.replace(/\W+/g, '-').toLowerCase()}-label`}>{label}</span>
      <button
        type="button"
        className="animated-select-trigger"
        aria-labelledby={`${label.replace(/\W+/g, '-').toLowerCase()}-label`}
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => {
          setActiveIndex(Math.max(0, options.findIndex((opt) => opt.value === value)));
          setOpen((current) => !current);
        }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            setOpen(true);
            setActiveIndex((current) => (current + (event.key === 'ArrowDown' ? 1 : options.length - 1)) % options.length);
          }
          if (event.key === 'Enter' && open) {
            event.preventDefault();
            choose(activeIndex);
          }
        }}
      >
        <span>{selected?.label}</span>
        <ChevronDown size={15} />
      </button>
      {open && (
        <div className="animated-select-menu" role="listbox" aria-labelledby={`${label.replace(/\W+/g, '-').toLowerCase()}-label`}>
          {options.map((option, index) => (
            <button
              type="button"
              key={option.value}
              role="option"
              aria-selected={option.value === value}
              className={`animated-select-option${option.value === value ? ' selected' : ''}${activeIndex === index ? ' active' : ''}`}
              onMouseEnter={() => setActiveIndex(index)}
              onClick={() => choose(index)}
            >
              <span className="animated-option-copy">
                <strong>{option.label}</strong>
                {option.description && <small>{option.description}</small>}
              </span>
              {option.value === value && <Check size={15} />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function PreferencesPage({ session }: { session: Session }) {
  const initialCache = useRef<PreferencesCacheData | null>(null);
  if (initialCache.current === null) {
    initialCache.current = readPreferencesCache(session.user.id);
  }
  const cachedData = initialCache.current;

  const [preferences, setPreferences] = useState<UserPreferences>(() => {
    return cachedData?.preferences ? { ...defaultPreferences, ...cachedData.preferences } : defaultPreferences;
  });
  const [initial, setInitial] = useState<UserPreferences | null>(() => {
    return cachedData?.preferences ? { ...defaultPreferences, ...cachedData.preferences } : null;
  });
  const [loading, setLoading] = useState<boolean>(() => !cachedData);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [cacheSize, setCacheSize] = useState<string>(() => computeClientCacheSize());
  const [clearingCache, setClearingCache] = useState(false);

  // Notion integration state
  const [notionInfo, setNotionInfo] = useState<NotionConnectionInfo>(() => {
    return cachedData?.notionInfo || { connected: false };
  });
  const [notionPages, setNotionPages] = useState<NotionPageItem[]>(() => {
    return cachedData?.notionInfo?.pages || [];
  });
  const [loadingPages, setLoadingPages] = useState(false);
  const hasLoadedRef = useRef(false);
  const initialRef = useRef<UserPreferences | null>(initial);
  initialRef.current = initial;

  // Calculate dirty state
  const dirty = !initial || JSON.stringify(preferences) !== JSON.stringify(initial);

  const showToast = (message: string, type: 'success' | 'error' = 'success') => {
    setToast({ message, type });
    setTimeout(() => {
      setToast(null);
    }, 3800);
  };

  // Fetch Notion connection info on-demand (e.g. after OAuth popup)
  async function fetchNotionStatus() {
    const targetApiBase = getApiBase();
    try {
      const res = await fetch(`${targetApiBase}/integrations/notion`, {
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      if (res.ok) {
        const info = (await res.json()) as NotionConnectionInfo;
        setNotionInfo(info);
        writePreferencesCache(session.user.id, preferences, info);
        if (info.connected) {
          void fetchNotionPages();
        }
        const targetExtId = getExtensionId();
        if (targetExtId && window.chrome?.runtime?.sendMessage) {
          window.chrome.runtime.sendMessage(targetExtId, {
            type: 'NOETIX_NOTION_STATUS_CHANGED',
            userId: session.user.id,
            notion: info,
          }).catch(() => undefined);
        }
        return info;
      }
    } catch (err) {
      console.error('Failed to load Notion status:', err);
    }
    return null;
  }

  // Load preferences & integrations from backend in ONE consolidated call (stale-while-revalidate)
  useEffect(() => {
    if (hasLoadedRef.current) return;
    hasLoadedRef.current = true;
    let active = true;

    async function loadData() {
      const cached = readPreferencesCache(session.user.id);
      const isFresh = cached && Date.now() - cached.cachedAt < PREFERENCES_CACHE_TTL_MS;

      // If cached data exists and notion is connected, render immediately
      if (isFresh && cached?.notionInfo?.connected) {
        if (active) setLoading(false);
        return;
      }

      // If no cached data exists at all, show loading spinner
      if (!cached) {
        setLoading(true);
      }

      const targetApiBase = getApiBase();
      try {
        const res = await fetch(`${targetApiBase}/auth/me`, {
          headers: { Authorization: `Bearer ${session.access_token}` },
        });
        if (res.ok) {
          const body = (await res.json()) as {
            preferences?: Partial<UserPreferences>;
            integrations?: { notion?: NotionConnectionInfo };
          };
          if (active) {
            let loaded: UserPreferences = defaultPreferences;
            if (body.preferences) {
              loaded = {
                language: body.preferences.language || 'auto',
                default_summary_type: (body.preferences.default_summary_type as SummaryStyle) || 'detailed',
                default_export_format: body.preferences.default_export_format || 'markdown',
                auto_open_youtube: body.preferences.auto_open_youtube ?? true,
                default_tab: (body.preferences.default_tab as DefaultTab) || 'summary',
                obsidian_vault_path: body.preferences.obsidian_vault_path || 'Knowledge/Noetix-Sync',
                obsidian_timestamps: body.preferences.obsidian_timestamps ?? true,
                obsidian_metadata: body.preferences.obsidian_metadata ?? true,
                obsidian_tag_style: (body.preferences.obsidian_tag_style as TagStyle) || 'hyphenated',
                ai_training_opt_out: body.preferences.ai_training_opt_out ?? true,
                telemetry_sharing: body.preferences.telemetry_sharing ?? false,
              };
              setPreferences((curr) => {
                // If user has unsaved edits, do not clobber their in-progress form
                const isDirty = initialRef.current && JSON.stringify(curr) !== JSON.stringify(initialRef.current);
                return isDirty ? curr : loaded;
              });
              setInitial(loaded);
            }
            const loadedNotion = body.integrations?.notion || { connected: false };
            if (body.integrations?.notion) {
              setNotionInfo(loadedNotion);
              if (body.integrations.notion.pages) {
                setNotionPages(body.integrations.notion.pages);
              }
            }
            writePreferencesCache(session.user.id, loaded, loadedNotion);
            setCacheSize(computeClientCacheSize());
          }
        }
      } catch (err) {
        console.error('Failed to load preferences:', err);
      } finally {
        if (active) setLoading(false);
      }
    }

    void loadData();

    // Listen for postMessage from Notion OAuth popup
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type === 'NOETIX_NOTION_CONNECTED') {
        void fetchNotionStatus();
        showToast('Notion workspace connected successfully!');
      }
    };
    window.addEventListener('message', onMessage);

    // Cross-tab broadcast channel for OAuth completions
    let bc: BroadcastChannel | null = null;
    try {
      bc = new BroadcastChannel('noetix_integrations');
      bc.onmessage = (event) => {
        if (event.data?.type === 'NOETIX_NOTION_CONNECTED') {
          void fetchNotionStatus();
          showToast('Notion workspace connected successfully!');
        }
      };
    } catch {}

    // Storage event for cross-window notifications
    const onStorage = (event: StorageEvent) => {
      if (event.key === 'noetix_notion_connected_at') {
        void fetchNotionStatus();
        showToast('Notion workspace connected successfully!');
      }
    };
    window.addEventListener('storage', onStorage);

    // Window focus recheck when returning from auth popup
    const onFocus = () => {
      void fetchNotionStatus();
    };
    window.addEventListener('focus', onFocus);

    return () => {
      active = false;
      window.removeEventListener('message', onMessage);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('focus', onFocus);
      if (bc) bc.close();
    };
  }, [session.access_token]);

  // A first-time OAuth signup is routed here once. Mark the setup visit so a
  // refresh or a later visit to /login does not send the same account back again.
  useEffect(() => {
    if (loading) return;
    try { localStorage.setItem(`noetix.preferences.onboarding.v1.${session.user.id}`, 'complete'); }
    catch { /* The preferences page remains usable when browser storage is disabled. */ }
  }, [loading, session.user.id]);

  // Fetch user Notion pages for destination picker
  async function fetchNotionPages() {
    setLoadingPages(true);
    const targetApiBase = getApiBase();
    try {
      const res = await fetch(`${targetApiBase}/integrations/notion/pages`, {
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      if (res.ok) {
        const body = (await res.json()) as { items?: NotionPageItem[] };
        setNotionPages(body.items || []);
      }
    } catch {
      // Ignored
    } finally {
      setLoadingPages(false);
    }
  }

  // Connect Notion OAuth flow
  async function handleConnectNotion() {
    const targetApiBase = getApiBase();
    try {
      const res = await fetch(`${targetApiBase}/integrations/notion/connect`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      if (!res.ok) throw new Error('Could not initiate Notion connection.');
      const data = (await res.json()) as { authorize_url?: string };
      if (data.authorize_url) {
        const popup = window.open(data.authorize_url, 'NoetixNotionOAuth', 'width=600,height=750');
        // Auto-poll connection status while the user connects
        let attempts = 0;
        let postCloseChecks = 0;
        const interval = setInterval(async () => {
          attempts += 1;
          const info = await fetchNotionStatus();
          if (info?.connected) {
            clearInterval(interval);
            showToast(`Connected to ${info.workspace_name || 'Notion Workspace'}!`);
            return;
          }
          if (popup?.closed) {
            postCloseChecks += 1;
          }
          if (postCloseChecks >= 6 || attempts >= 45) {
            clearInterval(interval);
          }
        }, 1500);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Notion connection failed.', 'error');
    }
  }

  // Disconnect Notion
  async function handleDisconnectNotion() {
    const targetApiBase = getApiBase();
    try {
      const res = await fetch(`${targetApiBase}/integrations/notion`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      if (res.ok) {
        const disconnected: NotionConnectionInfo = { connected: false };
        setNotionInfo(disconnected);
        setNotionPages([]);
        writePreferencesCache(session.user.id, preferences, disconnected);
        setCacheSize(computeClientCacheSize());
        showToast('Notion workspace disconnected.');
      }
    } catch {
      showToast('Could not disconnect Notion.', 'error');
    }
  }

  // Set Notion target page
  async function handleSetNotionTarget(pageId: string) {
    const selected = notionPages.find((p) => p.id === pageId);
    const targetApiBase = getApiBase();
    try {
      const res = await fetch(`${targetApiBase}/integrations/notion/target`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${session.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ page_id: pageId }),
      });
      if (res.ok) {
        const updated: NotionConnectionInfo = {
          ...notionInfo,
          target_page_id: pageId,
          target_page_name: selected?.title || 'Selected Page',
        };
        setNotionInfo(updated);
        writePreferencesCache(session.user.id, preferences, updated);
        setCacheSize(computeClientCacheSize());
        showToast(`Notion export target set to "${selected?.title || 'page'}".`);
      }
    } catch {
      showToast('Could not update Notion destination.', 'error');
    }
  }

  // Clear local cache action
  function handleClearCache() {
    setClearingCache(true);
    try {
      const preserveKeys = ['sb-auth-token', 'supabase.auth.token'];
      Object.keys(localStorage).forEach((k) => {
        if (!preserveKeys.some((p) => k.includes(p))) {
          localStorage.removeItem(k);
        }
      });
      sessionStorage.clear();
      setCacheSize(computeClientCacheSize());
      showToast('Local client cache cleared successfully.');
    } catch {
      showToast('Failed to clear cache.', 'error');
    } finally {
      setClearingCache(false);
    }
  }

  // Save preferences to backend & sync to extension
  async function handleSave(prefsToSave = preferences, showSuccessToast = true) {
    setSaving(true);
    const targetApiBase = getApiBase();
    try {
      const res = await fetch(`${targetApiBase}/auth/preferences`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${session.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(prefsToSave),
      });

      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { detail?: string } | null;
        throw new Error(body?.detail || 'Failed to save preferences.');
      }

      setInitial(prefsToSave);
      writePreferencesCache(session.user.id, prefsToSave, notionInfo);
      setCacheSize(computeClientCacheSize());

      // Broadcast to extension if installed
      const targetExtId = getExtensionId();
      if (targetExtId && window.chrome?.runtime?.sendMessage) {
        await window.chrome.runtime.sendMessage(targetExtId, {
          type: 'NOETIX_PREFERENCES_UPDATED',
          userId: session.user.id,
          preferences: prefsToSave,
        }).catch(() => undefined);
      }

      if (showSuccessToast) {
        showToast('Preferences saved and cloud sync updated.');
      }
    } catch (err) {
      if (showSuccessToast) {
        showToast(err instanceof Error ? err.message : 'Failed to save preferences.', 'error');
      }
    } finally {
      setSaving(false);
    }
  }

  // Update local state only; does not persist or broadcast until user clicks Save
  function updatePreference<K extends keyof UserPreferences>(key: K, value: UserPreferences[K]) {
    setPreferences((curr) => ({ ...curr, [key]: value }));
  }

  // Restore defaults in local state
  function handleRestoreDefaults() {
    setPreferences(defaultPreferences);
    showToast('Preferences reset to default values. Click Save to apply.');
  }

  return (
    <div className="pref-page">
      {/* Toast Notification */}
      {toast && (
        <div className={`pref-toast ${toast.type}`}>
          {toast.type === 'success' ? <CheckCircle2 size={18} /> : <Shield size={18} />}
          <span>{toast.message}</span>
        </div>
      )}

      {/* Main Content Area without left sidebar */}
      <main className="pref-container">
        <div className="pref-breadcrumb">
          <button
            type="button"
            className="pref-back-btn"
            onClick={() => {
              if (window.history.length > 1) {
                window.history.back();
              } else {
                window.location.assign('/');
              }
            }}
          >
            <ArrowLeft size={15} />
            <span>Back to Noetix</span>
          </button>
        </div>

        {/* Header Title & Sync Pill */}
        <div className="pref-header">
          <div>
            <div className="pref-eyebrow">
              <Sliders size={14} />
              <span>System Configuration</span>
            </div>
            <h1 className="pref-title">Settings</h1>
            <p className="pref-subtitle">
              Manage your default capture behaviors, knowledge export formats, and data privacy controls.
            </p>
          </div>

          <div className="pref-sync-pill">
            <span className="pref-pulse-dot">
              <span className="pref-pulse-ring" />
              <span className="pref-pulse-core" />
            </span>
            <span className="pref-sync-status">Cloud sync active</span>
            <span className="pref-sync-time">Just now</span>
          </div>
        </div>

        {/* Settings Sections */}
        <div className="pref-sections">
          {/* SECTION 1: General Preferences */}
          <section>
            <div className="pref-section-head">
              <span className="pref-section-badge">01</span>
              <div className="pref-section-info">
                <h2>General Preferences</h2>
                <p>Workspace behaviors, video automations, and synthesis depth.</p>
              </div>
            </div>

            <div className="pref-card">
              {/* Auto-open on YouTube */}
              <div className="pref-row">
                <div className="pref-row-left">
                  <div className="pref-row-icon blue">
                    <Video size={18} />
                  </div>
                  <div className="pref-row-text">
                    <h3>Auto-open on YouTube</h3>
                    <p>Launch the sidebar panel automatically when navigating to any supported video.</p>
                  </div>
                </div>
                <label className="pref-switch" aria-label="Auto-open on YouTube">
                  <input
                    type="checkbox"
                    checked={preferences.auto_open_youtube}
                    disabled={loading}
                    onChange={(e) => updatePreference('auto_open_youtube', e.target.checked)}
                  />
                  <span className="pref-slider" />
                </label>
              </div>

              {/* Default Workspace Tab */}
              <div className="pref-row">
                <div className="pref-row-left">
                  <div className="pref-row-icon">
                    <Sliders size={18} />
                  </div>
                  <div className="pref-row-text">
                    <h3>Default Workspace Tab</h3>
                    <p>Select which view is initially focused upon side-panel initialization.</p>
                  </div>
                </div>
                <div className="pref-segmented" role="radiogroup" aria-label="Default Workspace Tab">
                  {(['summary', 'transcript', 'notes', 'chat'] as DefaultTab[]).map((tab) => (
                    <button
                      key={tab}
                      type="button"
                      role="radio"
                      aria-checked={preferences.default_tab === tab}
                      className={`pref-segment-btn${preferences.default_tab === tab ? ' active' : ''}`}
                      onClick={() => updatePreference('default_tab', tab)}
                    >
                      {tab.charAt(0).toUpperCase() + tab.slice(1)}
                    </button>
                  ))}
                </div>
              </div>

              {/* AI Synthesis Depth */}
              <div className="pref-row-col">
                <div className="pref-row-left">
                  <div className="pref-row-icon blue">
                    <Sparkles size={18} />
                  </div>
                  <div className="pref-row-text">
                    <h3>AI Synthesis Depth</h3>
                    <p>Choose the baseline density for automated page &amp; video breakdowns.</p>
                  </div>
                </div>
                <div className="pref-depth-grid" role="radiogroup" aria-label="AI Synthesis Depth">
                  {summaryStyles.map(({ id, title, description, badge, icon: Icon }) => (
                    <button
                      key={id}
                      type="button"
                      role="radio"
                      aria-checked={preferences.default_summary_type === id}
                      className={`pref-depth-card${preferences.default_summary_type === id ? ' active' : ''}`}
                      onClick={() => updatePreference('default_summary_type', id)}
                    >
                      <div className="pref-depth-top">
                        <span className="pref-depth-icon">
                          <Icon size={16} />
                        </span>
                        <span className="pref-depth-badge">{badge}</span>
                      </div>
                      <div>
                        <h4 className="pref-depth-title">{title}</h4>
                        <p className="pref-depth-desc">{description}</p>
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Output Language */}
              <div className="pref-row has-dropdown">
                <div className="pref-row-left">
                  <div className="pref-row-icon">
                    <Languages size={18} />
                  </div>
                  <div className="pref-row-text">
                    <h3>Output Language</h3>
                    <p>Summaries, notes, and chat replies use this language.</p>
                  </div>
                </div>
                <AnimatedSelect
                  label="Output language"
                  value={preferences.language}
                  disabled={loading}
                  options={languageOptions}
                  onChange={(lang) => updatePreference('language', lang)}
                />
              </div>
            </div>
          </section>

          {/* SECTION 2: Export & Knowledge Base */}
          <section>
            <div className="pref-section-head">
              <span className="pref-section-badge">02</span>
              <div className="pref-section-info">
                <h2>Export &amp; Knowledge Base</h2>
                <p>Configure external destinations and sync targets for your captures.</p>
              </div>
            </div>

            <div className="pref-card">
              {/* Default Export Destination */}
              <div className="pref-row">
                <div className="pref-row-left">
                  <div className="pref-row-icon blue">
                    <Download size={18} />
                  </div>
                  <div className="pref-row-text">
                    <h3>Default Export Destination</h3>
                    <p>Pre-selected destination when the export dialog opens.</p>
                  </div>
                </div>
                <AnimatedSelect
                  label="Default export destination"
                  value={preferences.default_export_format}
                  disabled={loading}
                  options={[
                    { value: 'notion', label: 'Notion', description: 'Pages in your workspace' },
                    { value: 'obsidian', label: 'Obsidian', description: 'Notes in your vault' },
                    { value: 'markdown', label: 'Markdown', description: '.md files' },
                    { value: 'txt', label: 'Text', description: '.txt plain text' },
                  ]}
                  onChange={(v) => updatePreference('default_export_format', v)}
                />
              </div>

              {/* Obsidian Configuration */}
              <div className="pref-obsidian-subcard">
                <div className="pref-row-left" style={{ marginBottom: 14 }}>
                  <div className="pref-row-icon purple">
                    <Folder size={18} />
                  </div>
                  <div className="pref-row-text">
                    <h3>Obsidian Vault Configuration</h3>
                    <p>Direct filesystem synchronization for local-first knowledge management.</p>
                  </div>
                </div>

                {/* Target Folder Path */}
                <div>
                  <label htmlFor="obsidian-path" className="pref-row-text" style={{ display: 'block', marginBottom: 2 }}>
                    <h3 style={{ fontSize: 13 }}>Target Folder Path in Vault</h3>
                  </label>
                  <div className="pref-input-wrapper">
                    <Folder size={16} className="pref-input-icon" />
                    <input
                      id="obsidian-path"
                      type="text"
                      className="pref-input"
                      value={preferences.obsidian_vault_path}
                      disabled={loading}
                      placeholder="Knowledge/Noetix-Sync"
                      onChange={(e) => updatePreference('obsidian_vault_path', e.target.value)}
                    />
                  </div>
                  <span className="pref-input-hint">Relative to your Obsidian Vault root directory.</span>
                </div>

                {/* Checkboxes */}
                <div className="pref-checkbox-list">
                  <label className="pref-checkbox-label">
                    <input
                      type="checkbox"
                      checked={preferences.obsidian_timestamps}
                      disabled={loading}
                      onChange={(e) => updatePreference('obsidian_timestamps', e.target.checked)}
                    />
                    <span>
                      Clickable video timestamps in notes
                      <small>Generates deep links that seek video playback position directly.</small>
                    </span>
                  </label>

                  <label className="pref-checkbox-label">
                    <input
                      type="checkbox"
                      checked={preferences.obsidian_metadata}
                      disabled={loading}
                      onChange={(e) => updatePreference('obsidian_metadata', e.target.checked)}
                    />
                    <span>
                      Embed source URL and capture metadata
                      <small>Includes frontmatter YAML properties, channel name, and capture dates.</small>
                    </span>
                  </label>
                </div>

                {/* Tagging Convention */}
                <div style={{ marginTop: 18 }}>
                  <span className="pref-row-text">
                    <h3 style={{ fontSize: 13 }}>Tagging Convention Style</h3>
                  </span>
                  <div className="pref-tag-options">
                    {(
                      [
                        { id: 'camelCase', label: '#CamelCaseTags' },
                        { id: 'hyphenated', label: '#hyphenated-tags' },
                        { id: 'spaced', label: '#spaced tags' },
                      ] as { id: TagStyle; label: string }[]
                    ).map(({ id, label }) => (
                      <button
                        key={id}
                        type="button"
                        className={`pref-tag-pill${preferences.obsidian_tag_style === id ? ' active' : ''}`}
                        onClick={() => updatePreference('obsidian_tag_style', id)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Notion Configuration */}
              <div className="pref-notion-card" style={{ borderTop: '1px solid #f0ede8' }}>
                <div className="pref-notion-header">
                  <div className="pref-notion-brand">
                    <div className="pref-notion-logo">N</div>
                    <div className="pref-row-text">
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <h3>Notion Workspace Configuration</h3>
                        {notionInfo.connected && (
                          <span className="pref-badge-connected">
                            <span className="pref-badge-connected-dot" /> Connected
                          </span>
                        )}
                      </div>
                      <p>
                        {notionInfo.connected
                          ? `Connected to ${notionInfo.workspace_name || 'Notion Workspace'}. Sync structured notes and summaries directly to your pages.`
                          : 'Connect your Notion account to export structured summaries, key takeaways, and notes directly to your workspace.'}
                      </p>
                    </div>
                  </div>

                  {notionInfo.connected ? (
                    <button type="button" className="pref-btn-disconnect" onClick={() => void handleDisconnectNotion()}>
                      Disconnect
                    </button>
                  ) : (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <button
                        type="button"
                        className="pref-btn-clear-cache"
                        onClick={() => void fetchNotionStatus()}
                        title="Check connection status"
                      >
                        <RefreshCw size={12} /> Check status
                      </button>
                      <button type="button" className="pref-btn-connect" onClick={() => void handleConnectNotion()}>
                        Connect Notion
                      </button>
                    </div>
                  )}
                </div>

                {/* Notion Target Page Selector */}
                {notionInfo.connected && (
                  <div style={{ marginTop: 14 }}>
                    <label className="pref-row-text" style={{ display: 'block', marginBottom: 6 }}>
                      <h3 style={{ fontSize: 13 }}>Target Export Page</h3>
                    </label>
                    {loadingPages ? (
                      <span style={{ fontSize: 12, color: '#737686' }}>Loading your Notion pages...</span>
                    ) : notionPages.length > 0 ? (
                      <AnimatedSelect
                        label="Target Export Page"
                        value={notionInfo.target_page_id || notionPages[0].id}
                        options={notionPages.map((page) => ({
                          value: page.id,
                          label: page.title || 'Untitled Page',
                        }))}
                        onChange={(pageId) => void handleSetNotionTarget(pageId)}
                      />
                    ) : (
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '10px 14px', background: '#f6f3ee', borderRadius: 8, border: '1px solid #e5e2dd' }}>
                        <span style={{ fontSize: 13, color: '#1c1c19', fontWeight: 500 }}>
                          {notionInfo.target_page_name ? `Destination: ${notionInfo.target_page_name}` : 'No destination page selected'}
                        </span>
                        <button
                          type="button"
                          className="pref-btn-clear-cache"
                          onClick={() => void fetchNotionPages()}
                          style={{ padding: '4px 10px' }}
                        >
                          <RefreshCw size={12} /> Select destination page
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* SECTION 3: Privacy & AI Data Control */}
          <section>
            <div className="pref-section-head">
              <span className="pref-section-badge">03</span>
              <div className="pref-section-info">
                <h2>Privacy &amp; AI Data Control</h2>
                <p>Manage local memory storage and review how your data interacts with models.</p>
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              {/* Strict Isolation Principle Card */}
              <div className="pref-isolation-card">
                <div className="pref-isolation-icon">
                  <Shield size={20} />
                </div>
                <div className="pref-isolation-text">
                  <h3>Strict Isolation Principle</h3>
                  <p>
                    Noetix processes your captured content using isolated inference pipelines. None of your video transcripts,
                    personal notes, or reading habits are ever used to train public foundational AI models.
                  </p>
                </div>
              </div>

              {/* Data & AI Controls Card */}
              <div className="pref-card">
                {/* Local Client Cache */}
                <div className="pref-row">
                  <div className="pref-row-left">
                    <div className="pref-row-icon">
                      <HardDrive size={18} />
                    </div>
                    <div className="pref-row-text">
                      <h3>Local Client Cache</h3>
                      <p>Stored embeddings, cached transcripts, and offline temporary states on this machine.</p>
                    </div>
                  </div>
                  <div className="pref-cache-action">
                    <span className="pref-cache-size">{cacheSize}</span>
                    <button
                      type="button"
                      className="pref-btn-clear-cache"
                      disabled={clearingCache}
                      onClick={() => handleClearCache()}
                    >
                      <RotateCcw size={13} />
                      {clearingCache ? 'Clearing...' : 'Clear Local Cache'}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </section>
        </div>

        {/* Account Info Footer */}
        <div className="pref-account-card">
          <div className="pref-account-info">
            <strong>{session.user.email}</strong>
            <span>Signed in to Noetix • Preferences follow your account across devices</span>
          </div>
          <div className="pref-account-actions">
            <a href="/account/billing" className="pref-account-link">
              Account &amp; Plans
            </a>
            <button
              type="button"
              className="pref-btn-signout"
              onClick={async () => {
                await supabase.auth.signOut();
                window.location.assign('/');
              }}
            >
              <LogOut size={14} />
              Sign out
            </button>
          </div>
        </div>
      </main>

      {/* Floating Bottom Action Bar */}
      <aside className="pref-floating-bar" aria-label="Preference Actions">
        <div className={`pref-floating-status${!dirty ? ' saved' : ''}`}>
          {dirty ? (
            <>
              <span style={{ width: 6, height: 6, borderRadius: '50%', background: '#2563eb' }} />
              <span>Unsaved changes in workspace preferences</span>
            </>
          ) : (
            <>
              <Check size={16} />
              <span>All changes saved automatically to cloud</span>
            </>
          )}
        </div>

        <div className="pref-floating-actions">
          <button
            type="button"
            className="pref-btn-restore"
            disabled={loading || saving}
            onClick={() => handleRestoreDefaults()}
          >
            <RotateCcw size={14} />
            Restore Defaults
          </button>
          <button
            type="button"
            className="pref-btn-sync"
            disabled={loading || saving || !dirty}
            onClick={() => void handleSave()}
          >
            {saving ? (
              <RefreshCw size={14} className="animate-spin" />
            ) : (
              <Save size={14} />
            )}
            {saving ? 'Saving...' : 'Save'}
          </button>
        </div>
      </aside>
    </div>
  );
}
