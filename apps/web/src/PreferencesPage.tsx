import { useEffect, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  FileText,
  HardDrive,
  Languages,
  ListVideo,
  RefreshCw,
  RotateCcw,
  Save,
  Shield,
  Sliders,
  Sparkles,
  Video,
  Zap,
} from 'lucide-react';
import './preferences.css';
import { DeleteAccountSection } from './DeleteAccountSection';

/** Only a video has timestamps, so only a video can be broken down by them. */
export type VideoSummaryStyle = 'quick' | 'detailed' | 'transcript';
export type WebpageSummaryStyle = 'quick' | 'detailed';
export type DefaultTab = 'summary' | 'transcript' | 'notes' | 'chat';

export interface UserPreferences {
  language: string;
  video_summary_type: VideoSummaryStyle;
  webpage_summary_type: WebpageSummaryStyle;
  auto_open_youtube: boolean;
  default_tab: DefaultTab;
}

export interface NotionConnectionInfo {
  connected: boolean;
  workspace_name?: string;
}

const defaultPreferences: UserPreferences = {
  language: 'auto',
  video_summary_type: 'detailed',
  webpage_summary_type: 'detailed',
  auto_open_youtube: true,
  default_tab: 'summary',
};

const PREFERENCES_CACHE_TTL_MS = 5 * 60 * 1000;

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
    const payload: PreferencesCacheData = { preferences, notionInfo, cachedAt: Date.now() };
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
    if (totalBytes < 1024) return `${totalBytes} B · ${itemCount} items`;
    if (totalBytes < 1024 * 1024) return `${(totalBytes / 1024).toFixed(1)} KB · ${itemCount} items`;
    return `${(totalBytes / (1024 * 1024)).toFixed(1)} MB · ${itemCount} items`;
  } catch {
    return '0.0 KB';
  }
}

export function getApiBase(): string {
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

type StyleCard<T extends string> = { id: T; title: string; description: string; badge: string; icon: typeof Zap };

const videoSummaryStyles: StyleCard<VideoSummaryStyle>[] = [
  { id: 'quick', title: 'Concise', description: 'The core premise and a handful of takeaways.', badge: 'Quick read', icon: Zap },
  { id: 'detailed', title: 'Deep dive', description: 'Full breakdown with evidence, nuance and chapters.', badge: 'Balanced', icon: Sparkles },
  { id: 'transcript', title: 'Timestamp walkthrough', description: 'Every section in order, following the transcript.', badge: 'Most detail', icon: ListVideo },
];

const webpageSummaryStyles: StyleCard<WebpageSummaryStyle>[] = [
  { id: 'quick', title: 'Concise', description: 'The core argument and a handful of takeaways.', badge: 'Quick read', icon: Zap },
  { id: 'detailed', title: 'Deep dive', description: 'Full breakdown with evidence, nuance and structure.', badge: 'Balanced', icon: Sparkles },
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
  /** A locked option is listed but cannot be chosen; `hint` labels it (e.g. the plan that unlocks it). */
  options: { value: string; label: string; description?: string; locked?: boolean; hint?: string }[];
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
    if (option?.locked) return;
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
        <ChevronDown size={14} />
      </button>
      {open && (
        <div className="animated-select-menu" role="listbox" aria-labelledby={`${label.replace(/\W+/g, '-').toLowerCase()}-label`}>
          {options.map((option, index) => (
            <button
              type="button"
              key={option.value}
              role="option"
              aria-selected={option.value === value}
              aria-disabled={option.locked || undefined}
              className={`animated-select-option${option.value === value ? ' selected' : ''}${activeIndex === index ? ' active' : ''}${option.locked ? ' locked' : ''}`}
              onMouseEnter={() => setActiveIndex(index)}
              onClick={() => choose(index)}
            >
              <span className="animated-option-copy">
                <strong>{option.label}</strong>
                {option.description && <small>{option.description}</small>}
              </span>
              {option.hint && <span className="animated-option-hint">{option.hint}</span>}
              {option.value === value && <Check size={14} />}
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
  const [notionInfo, setNotionInfo] = useState<NotionConnectionInfo>(() => {
    return cachedData?.notionInfo || { connected: false };
  });
  const initialRef = useRef<UserPreferences | null>(initial);
  initialRef.current = initial;
  const preferencesRef = useRef(preferences);
  preferencesRef.current = preferences;
  const sessionRef = useRef(session);
  sessionRef.current = session;

  const dirty = !initial || JSON.stringify(preferences) !== JSON.stringify(initial);
  const isWelcome = new URLSearchParams(window.location.search).get('welcome') === '1';

  const showToast = (message: string, type: 'success' | 'error' = 'success') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 3800);
  };

  const notionHandoffHandledRef = useRef(false);

  async function fetchNotionStatus(returnToOrigin = false) {
    const targetApiBase = getApiBase();
    try {
      const res = await fetch(`${targetApiBase}/integrations/notion`, {
        headers: { Authorization: `Bearer ${sessionRef.current.access_token}` },
      });
      if (res.ok) {
        const info = (await res.json()) as NotionConnectionInfo;
        setNotionInfo(info);
        writePreferencesCache(session.user.id, preferencesRef.current, info);
        const targetExtId = getExtensionId();
        if (targetExtId && window.chrome?.runtime?.sendMessage) {
          window.chrome.runtime.sendMessage(targetExtId, {
            type: 'NOETIX_NOTION_STATUS_CHANGED',
            userId: session.user.id,
            notion: info,
            returnToOrigin,
          }).catch(() => undefined);
        }
        return info;
      }
    } catch (err) {
      console.error('Failed to load Notion status:', err);
    }
    return null;
  }

  useEffect(() => {
    // No "has loaded" ref here: under StrictMode its cleanup would cancel the
    // only load, leaving `loading` true and every control disabled. `active`
    // already discards a superseded run, and keying on the user id (not the
    // access token) keeps a token refresh from reloading the page.
    let active = true;

    async function loadData() {
      const cached = readPreferencesCache(session.user.id);
      const isFresh = cached && Date.now() - cached.cachedAt < PREFERENCES_CACHE_TTL_MS;

      // A fresh cache is used whether or not Notion is connected: a new connection is
      // announced by the NOETIX_NOTION_CONNECTED listeners below, which re-read the status.
      if (isFresh && cached?.notionInfo) {
        if (active) setLoading(false);
        return;
      }

      if (!cached) setLoading(true);

      const targetApiBase = getApiBase();
      const authHeaders = { Authorization: `Bearer ${sessionRef.current.access_token}` };
      try {
        const [prefsRes, notionRes] = await Promise.all([
          fetch(`${targetApiBase}/auth/preferences`, { headers: authHeaders }),
          fetch(`${targetApiBase}/integrations/notion`, { headers: authHeaders }),
        ]);
        if (!active) return;

        let loaded: UserPreferences = cached?.preferences
          ? { ...defaultPreferences, ...cached.preferences }
          : defaultPreferences;
        if (prefsRes.ok) {
          const body = (await prefsRes.json()) as Partial<UserPreferences>;
          loaded = {
            language: body.language || 'auto',
            video_summary_type: (body.video_summary_type as VideoSummaryStyle) || 'detailed',
            webpage_summary_type: (body.webpage_summary_type as WebpageSummaryStyle) || 'detailed',
            auto_open_youtube: body.auto_open_youtube ?? true,
            default_tab: (body.default_tab as DefaultTab) || 'summary',
          };
          setPreferences((curr) => {
            const isDirty = initialRef.current && JSON.stringify(curr) !== JSON.stringify(initialRef.current);
            return isDirty ? curr : loaded;
          });
          setInitial(loaded);
        }

        const loadedNotion = notionRes.ok
          ? ((await notionRes.json()) as NotionConnectionInfo)
          : (cached?.notionInfo ?? { connected: false });
        setNotionInfo(loadedNotion);
        writePreferencesCache(session.user.id, loaded, loadedNotion);
        setCacheSize(computeClientCacheSize());
      } catch (err) {
        console.error('Failed to load preferences:', err);
      } finally {
        if (active) setLoading(false);
      }
    }

    void loadData();

    const onMessage = (event: MessageEvent) => {
      if (event.data?.type === 'NOETIX_NOTION_CONNECTED') {
        void fetchNotionStatus();
        showToast('Notion workspace connected successfully!');
      }
    };
    window.addEventListener('message', onMessage);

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

    const onStorage = (event: StorageEvent) => {
      if (event.key === 'noetix_notion_connected_at') {
        void fetchNotionStatus();
        showToast('Notion workspace connected successfully!');
      }
    };
    window.addEventListener('storage', onStorage);

    return () => {
      active = false;
      window.removeEventListener('message', onMessage);
      window.removeEventListener('storage', onStorage);
      if (bc) bc.close();
    };
  }, [session.user.id]);

  useEffect(() => {
    if (loading) return;
    try { localStorage.setItem(`noetix.preferences.onboarding.v1.${session.user.id}`, 'complete'); }
    catch { /* Storage disabled — preferences still usable */ }
  }, [loading, session.user.id]);

  useEffect(() => {
    if (loading || window.location.hash !== '#integrations') return;
    requestAnimationFrame(() => document.getElementById('integrations')?.scrollIntoView({ behavior: 'smooth' }));
  }, [loading]);

  // Seamless extension hand-off: either jump straight into Notion OAuth (?connect=notion&handoff=1),
  // or finish returning from Notion OAuth (?notion_connected=1&handoff=1) and bounce back to the origin tab.
  useEffect(() => {
    if (notionHandoffHandledRef.current) return;
    const params = new URLSearchParams(window.location.search);
    const isHandoff = params.get('handoff') === '1';
    const wantsConnect = params.get('connect') === 'notion';
    const justConnected = params.get('notion_connected') === '1';
    const notionError = params.get('notion_error');
    if (!wantsConnect && !justConnected && !notionError) return;

    notionHandoffHandledRef.current = true;
    const cleanUrl = `${window.location.pathname}${window.location.hash || '#integrations'}`;
    window.history.replaceState({}, '', cleanUrl);

    if (notionError) {
      showToast('Notion connection was cancelled. Click Connect Notion to try again.', 'error');
      return;
    }

    if (justConnected) {
      showToast('Notion workspace connected! Returning to your tab…');
      void fetchNotionStatus(isHandoff);
      return;
    }

    if (wantsConnect) {
      void (async () => {
        const info = await fetchNotionStatus(false);
        if (info?.connected) {
          if (isHandoff) await fetchNotionStatus(true);
          return;
        }
        try {
          const res = await fetch(`${getApiBase()}/integrations/notion/connect`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${sessionRef.current.access_token}` },
          });
          if (!res.ok) throw new Error('Could not initiate Notion connection.');
          const data = (await res.json()) as { authorize_url?: string };
          if (data.authorize_url) {
            window.location.assign(data.authorize_url);
          }
        } catch (err) {
          showToast(err instanceof Error ? err.message : 'Notion connection failed.', 'error');
        }
      })();
    }
  }, [session.user.id]);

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
          if (popup?.closed) postCloseChecks += 1;
          if (postCloseChecks >= 6 || attempts >= 45) clearInterval(interval);
        }, 1500);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Notion connection failed.', 'error');
    }
  }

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
        writePreferencesCache(session.user.id, preferences, disconnected);
        setCacheSize(computeClientCacheSize());
        showToast('Notion workspace disconnected.');
      }
    } catch {
      showToast('Could not disconnect Notion.', 'error');
    }
  }

  function handleClearCache() {
    setClearingCache(true);
    try {
      const preserveKeys = ['sb-auth-token', 'supabase.auth.token'];
      Object.keys(localStorage).forEach((k) => {
        if (!preserveKeys.some((p) => k.includes(p))) localStorage.removeItem(k);
      });
      sessionStorage.clear();
      setCacheSize(computeClientCacheSize());
      showToast('Local cache cleared.');
    } catch {
      showToast('Failed to clear cache.', 'error');
    } finally {
      setClearingCache(false);
    }
  }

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
        const body = (await res.json().catch(() => null)) as { detail?: string; error?: { message?: string } } | null;
        throw new Error(body?.detail || body?.error?.message || 'Failed to save preferences.');
      }

      setInitial(prefsToSave);
      writePreferencesCache(session.user.id, prefsToSave, notionInfo);
      setCacheSize(computeClientCacheSize());

      const targetExtId = getExtensionId();
      if (targetExtId && window.chrome?.runtime?.sendMessage) {
        await window.chrome.runtime.sendMessage(targetExtId, {
          type: 'NOETIX_PREFERENCES_UPDATED',
          userId: session.user.id,
          preferences: prefsToSave,
        }).catch(() => undefined);
      }

      if (showSuccessToast) showToast('Preferences saved.');
    } catch (err) {
      if (showSuccessToast) showToast(err instanceof Error ? err.message : 'Failed to save preferences.', 'error');
    } finally {
      setSaving(false);
    }
  }

  function updatePreference<K extends keyof UserPreferences>(key: K, value: UserPreferences[K]) {
    setPreferences((curr) => ({ ...curr, [key]: value }));
  }

  function handleRestoreDefaults() {
    setPreferences(defaultPreferences);
    showToast('Reset to defaults. Click Save to apply.');
  }

  return (
    <div className="pref-page">
      {toast && (
        <div className={`pref-toast ${toast.type}`} role="status" aria-live="polite">
          {toast.type === 'success' ? <CheckCircle2 size={15} /> : <Shield size={15} />}
          <span>{toast.message}</span>
        </div>
      )}

      <div className="pref-layout">
        {/* Main content */}
        <main className="pref-main">
          <div className="pref-page-header">
            <h1>{isWelcome ? 'Set up Noetix' : 'Settings'}</h1>
            <p>
              {isWelcome
                ? 'A few defaults to get you started. You can change any of them later.'
                : 'Manage how Noetix writes, what it opens, and how your data is handled.'}
            </p>
          </div>

          <div className="pref-sections">
            {/* ── 01: Summaries ─────────────────────────── */}
            <section id="summaries" className="pref-section">
              <div className="pref-section-head">
                <span className="pref-section-icon purple"><Sparkles size={15} /></span>
                <div>
                  <h2>Summaries</h2>
                  <p>How Noetix writes, and the language it writes in.</p>
                </div>
              </div>

              <div className="pref-panel">
                <div className="pref-row has-dropdown">
                  <div className="pref-row-left">
                    <div className="pref-row-icon">
                      <Languages size={16} />
                    </div>
                    <div className="pref-row-text">
                      <h3>Output language</h3>
                      <p>Transcripts (when available), summaries, notes, and chat replies use this language.</p>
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

                <div className="pref-row-col">
                  <div className="pref-row-left">
                    <div className="pref-row-icon blue">
                      <Video size={16} />
                    </div>
                    <div className="pref-row-text">
                      <h3>YouTube videos</h3>
                      <p>Default depth for a video summary.</p>
                    </div>
                  </div>
                  <div className="pref-depth-grid" role="radiogroup" aria-label="Summary style for YouTube videos">
                    {videoSummaryStyles.map(({ id, title, description, badge, icon: Icon }) => (
                      <button
                        key={id}
                        type="button"
                        role="radio"
                        aria-checked={preferences.video_summary_type === id}
                        disabled={loading}
                        className={`pref-depth-card${preferences.video_summary_type === id ? ' active' : ''}`}
                        onClick={() => updatePreference('video_summary_type', id)}
                      >
                        <div className="pref-depth-top">
                          <span className="pref-depth-icon"><Icon size={14} /></span>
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

                <div className="pref-row-col">
                  <div className="pref-row-left">
                    <div className="pref-row-icon">
                      <FileText size={16} />
                    </div>
                    <div className="pref-row-text">
                      <h3>Web pages</h3>
                      <p>Articles have no timestamps, so they get their own styles.</p>
                    </div>
                  </div>
                  <div className="pref-depth-grid is-two-up" role="radiogroup" aria-label="Summary style for web pages">
                    {webpageSummaryStyles.map(({ id, title, description, badge, icon: Icon }) => (
                      <button
                        key={id}
                        type="button"
                        role="radio"
                        aria-checked={preferences.webpage_summary_type === id}
                        disabled={loading}
                        className={`pref-depth-card${preferences.webpage_summary_type === id ? ' active' : ''}`}
                        onClick={() => updatePreference('webpage_summary_type', id)}
                      >
                        <div className="pref-depth-top">
                          <span className="pref-depth-icon"><Icon size={14} /></span>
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
              </div>
            </section>

            {/* ── 02: Workspace ─────────────────────────── */}
            <section id="workspace" className="pref-section">
              <div className="pref-section-head">
                <span className="pref-section-icon blue"><Sliders size={15} /></span>
                <div>
                  <h2>Workspace</h2>
                  <p>How the side panel opens and what it shows first.</p>
                </div>
              </div>

              <div className="pref-panel">
                <div className="pref-row">
                  <div className="pref-row-left">
                    <div className="pref-row-icon blue">
                      <Video size={16} />
                    </div>
                    <div className="pref-row-text">
                      <h3>Auto-open on YouTube</h3>
                      <p>Launch the sidebar automatically when you navigate to a supported video.</p>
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

                <div className="pref-row">
                  <div className="pref-row-left">
                    <div className="pref-row-icon">
                      <Sliders size={16} />
                    </div>
                    <div className="pref-row-text">
                      <h3>Default tab</h3>
                      <p>The view shown first when the panel opens.</p>
                    </div>
                  </div>
                  <div className="pref-segmented" role="radiogroup" aria-label="Default tab">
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
              </div>
            </section>

            {/* ── 03: Integrations ──────────────────────── */}
            <section id="integrations" className="pref-section">
              <div className="pref-section-head">
                <span className="pref-section-icon amber"><Zap size={15} /></span>
                <div>
                  <h2>Integrations</h2>
                  <p>Connect a workspace to export summaries and notes directly.</p>
                </div>
              </div>

              <div className="pref-panel">
                <div className="pref-notion-row">
                  <div className="pref-notion-left">
                    <div className="pref-notion-logo">N</div>
                    <div className="pref-notion-info">
                      <div className="pref-notion-title-row">
                        <span className="pref-notion-name">Notion</span>
                        {notionInfo.connected && (
                          <span className="pref-badge-connected">
                            <span className="pref-badge-dot" />
                            Connected
                          </span>
                        )}
                      </div>
                      <p className="pref-notion-desc">
                        {notionInfo.connected
                          ? `Exporting to ${notionInfo.workspace_name || 'your workspace'}. Noetix creates a Noetix/ page automatically.`
                          : 'Export summaries, highlights and notes straight to your Notion workspace.'}
                      </p>
                    </div>
                  </div>
                  <div className="pref-notion-actions">
                    {notionInfo.connected ? (
                      <button type="button" className="pref-btn-disconnect" onClick={() => void handleDisconnectNotion()}>
                        Disconnect
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="pref-btn-icon"
                          onClick={() => void fetchNotionStatus()}
                          title="Check connection status"
                        >
                          <RefreshCw size={13} />
                        </button>
                        <button type="button" className="pref-btn-connect" onClick={() => void handleConnectNotion()}>
                          Connect Notion
                        </button>
                      </>
                    )}
                  </div>
                </div>
                {notionInfo.connected && (
                  <div className="pref-notion-path">
                    Exports go to <code>Noetix / YouTube · Web Pages / &lt;title&gt;</code>, created on first export.
                  </div>
                )}
              </div>
            </section>

            {/* ── 04: Privacy & data ────────────────────── */}
            <section id="privacy" className="pref-section">
              <div className="pref-section-head">
                <span className="pref-section-icon green"><Shield size={15} /></span>
                <div>
                  <h2>Privacy &amp; Data</h2>
                  <p>What stays on this device and how your content is handled.</p>
                </div>
              </div>

              <div className="pref-privacy-stack">
                <div className="pref-isolation-card">
                  <div className="pref-isolation-icon">
                    <Shield size={18} />
                  </div>
                  <div className="pref-isolation-body">
                    <h3>How your content is used</h3>
                    <p>
                      We don’t sell your content or train AI models on it. To answer you, the text a request needs is
                      sent to our AI providers. <a href="/privacy">Read the Privacy Policy</a>.
                    </p>
                  </div>
                </div>

                <div className="pref-panel">
                  <div className="pref-row">
                    <div className="pref-row-left">
                      <div className="pref-row-icon">
                        <HardDrive size={16} />
                      </div>
                      <div className="pref-row-text">
                        <h3>Local cache</h3>
                        <p>Cached transcripts and offline data stored on this device.</p>
                      </div>
                    </div>
                    <div className="pref-cache-action">
                      <span className="pref-cache-size">{cacheSize}</span>
                      <button
                        type="button"
                        className="pref-btn-ghost"
                        disabled={clearingCache}
                        onClick={() => handleClearCache()}
                      >
                        <RotateCcw size={12} />
                        {clearingCache ? 'Clearing…' : 'Clear'}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </section>

            {!isWelcome && <DeleteAccountSection session={session} apiBase={getApiBase()} />}
          </div>

          {/* Account footer */}
          <footer className="pref-account-footer">
            <div className="pref-account-info">
              <strong>{session.user.email}</strong>
              <span>Preferences sync across your devices</span>
            </div>
            <a href="/account/billing" className="pref-account-link">
              Account &amp; Plans
            </a>
          </footer>
        </main>
      </div>

      {/* Floating save bar */}
      <div className="pref-bar" aria-label="Save preferences">
        <div className={`pref-bar-status${!dirty ? ' saved' : ''}`}>
          {dirty ? (
            <>
              <span className="pref-bar-dot" />
              Unsaved changes
            </>
          ) : (
            <>
              <Check size={13} />
              All changes saved
            </>
          )}
        </div>
        <div className="pref-bar-actions">
          <button
            type="button"
            className="pref-btn-ghost"
            disabled={loading || saving}
            onClick={() => handleRestoreDefaults()}
          >
            <RotateCcw size={12} />
            Restore defaults
          </button>
          <button
            type="button"
            className="pref-btn-save"
            disabled={loading || saving || !dirty}
            onClick={() => void handleSave()}
          >
            {saving ? (
              <RefreshCw size={13} className="spin" />
            ) : (
              <Save size={13} />
            )}
            {saving ? 'Saving…' : 'Save changes'}
          </button>
        </div>
      </div>
    </div>
  );
}
