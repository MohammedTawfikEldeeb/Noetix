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
/** Slide deck styles and lengths (packages/slides THEMES and LENGTHS). */
export type SlideTheme = 'aurora' | 'editorial' | 'bold' | 'swiss' | 'sunset' | 'notebook' | 'forest' | 'ocean' | 'terminal' | 'royal';
export type SlideLength = 'short' | 'standard' | 'detailed';

/** Backend `user_preferences`, as exposed by GET and PUT /auth/preferences. */
export interface UserPreferences {
  language: OutputLanguage;
  video_summary_type: VideoSummaryType;
  webpage_summary_type: WebpageSummaryType;
  auto_open_youtube: boolean;
  default_tab: DefaultTab;
  /** Null until the first deck: the style picker shows while it is unset. */
  slide_theme: SlideTheme | null;
  slide_length: SlideLength;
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
