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

export interface UserPreferences {
  language: string;
  default_summary_type: string;
  default_export_format: string;
  auto_open_youtube: boolean;
  default_tab: string;
  obsidian_vault_path: string;
  obsidian_timestamps: boolean;
  obsidian_metadata: boolean;
  obsidian_tag_style: string;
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

export interface OutputLanguageSetting {
  language: string;
  summaryType: string;
  fresh: boolean;
}
