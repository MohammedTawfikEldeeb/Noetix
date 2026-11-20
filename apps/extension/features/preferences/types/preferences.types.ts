export interface NotionConnectionInfo {
  connected: boolean;
  workspace_name?: string | null;
}

export type OutputLanguage = 'auto' | 'en' | 'ar' | 'ar-SA' | 'ar-EG' | 'es' | 'fr' | 'de' | 'pt' | 'hi' | 'ja' | 'ko' | 'zh';
/** Styles a video can use. "transcript" walks the timestamps in order. */
export type VideoSummaryType = 'quick' | 'detailed' | 'transcript';
/** A webpage has no timestamps, so it cannot use the transcript breakdown. */
export type WebpageSummaryType = 'quick' | 'detailed';
export type DefaultTab = 'summary' | 'transcript' | 'notes' | 'chat';

/** Backend `user_preferences`, as exposed by GET and PUT /auth/preferences. */
export interface UserPreferences {
  language: OutputLanguage;
  video_summary_type: VideoSummaryType;
  webpage_summary_type: WebpageSummaryType;
  auto_open_youtube: boolean;
  default_tab: DefaultTab;
  ai_training_opt_out: boolean;
  telemetry_sharing: boolean;
}

/** Local snapshot of preferences; the backend is the source of truth. */
export interface PreferencesSnapshot {
  preferences: UserPreferences;
  syncedAt: number;
}

/** Local snapshot of the Notion connection; the backend is the source of truth. */
export interface NotionSnapshot {
  value: NotionConnectionInfo;
  cachedAt: number;
}
