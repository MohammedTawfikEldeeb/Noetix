export interface NotionPage {
  id: string;
  title: string;
  url?: string;
}

export interface NotionConnectionInfo {
  connected: boolean;
  workspace_name?: string | null;
  target_page_id?: string | null;
  target_page_name?: string | null;
  pages?: NotionPage[];
}

export type OutputLanguage = 'auto' | 'en' | 'ar' | 'ar-SA' | 'ar-EG' | 'es' | 'fr' | 'de' | 'pt' | 'hi' | 'ja' | 'ko' | 'zh';
export type SummaryType = 'quick' | 'detailed' | 'transcript';
export type ExportFormat = 'markdown' | 'txt' | 'obsidian' | 'notion';
export type DefaultTab = 'summary' | 'transcript' | 'notes' | 'chat';
export type ObsidianTagStyle = 'camelCase' | 'hyphenated' | 'spaced';

/** Backend `user_preferences`, as exposed by GET /auth/me and PUT /auth/preferences. */
export interface UserPreferences {
  language: OutputLanguage;
  default_summary_type: SummaryType;
  default_export_format: ExportFormat;
  auto_open_youtube: boolean;
  default_tab: DefaultTab;
  obsidian_vault_path: string;
  obsidian_timestamps: boolean;
  obsidian_metadata: boolean;
  obsidian_tag_style: ObsidianTagStyle;
  ai_training_opt_out: boolean;
  telemetry_sharing: boolean;
}

export interface UserMeProfile {
  id: string;
  display_name: string | null;
  avatar_url: string | null;
  created_at: string;
  preferences: UserPreferences;
  integrations: {
    notion: NotionConnectionInfo;
  };
  cachedAt?: number;
}

/** Local snapshot of preferences; the backend is the source of truth. */
export interface PreferencesSnapshot {
  preferences: UserPreferences;
  syncedAt: number;
}
