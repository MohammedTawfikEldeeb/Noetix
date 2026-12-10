export type SourceType = 'youtube' | 'webpage' | 'pdf';

export type HighlightColor = 'blue' | 'yellow' | 'green' | 'pink' | 'purple' | 'orange' | 'red';

export interface LibraryItemSummary {
  id: string;
  source_type: SourceType;
  source_id: string;
  video_id: string | null;
  page_id: string | null;
  pdf_id: string | null;
  url: string;
  title: string;
  author: string | null;
  processing_status: string;
  updated_at: string;
  has_summary: boolean;
  notes_count: number;
  highlights_count: number;
  conversations_count: number;
  decks_count?: number;
}

export interface LibraryListResponse {
  items: LibraryItemSummary[];
  total: number;
  has_more: boolean;
}

export interface SavedSummary {
  id: string;
  type: string;
  text: string;
  output_language: string | null;
}

export interface SelectionSummary {
  id: string;
  text: string;
  selected_text: string;
  created_at?: string;
}

export interface LibraryNote {
  id: string;
  body: string;
  start_seconds: number | null;
  source_text: string | null;
  instruction: string | null;
  created_at: string | null;
}

export interface LibraryHighlight {
  id: string;
  selected_text: string;
  color: HighlightColor;
  anchor_data: { exact: string; prefix?: string; suffix?: string; start_seconds?: string; end_seconds?: string } | null;
  created_at: string | null;
}

export interface ConversationSummary {
  id: string;
  title: string;
  updated_at: string;
}

export interface ChatMessage {
  id?: string;
  role: 'user' | 'assistant';
  body: string;
  created_at?: string;
}

export interface TranscriptSegment {
  text: string;
  start_seconds: number;
  duration_seconds?: number;
}

export interface LibraryItemDetail {
  id: string;
  source_type: SourceType;
  source_id: string;
  url: string;
  title: string;
  author?: string | null;
  page_count?: number;
  size_class?: 'small' | 'large';
  index_status?: string;
  has_cloud_file?: boolean;
  file_size_bytes?: number | null;
  cloud_storage_configured?: boolean;
  summary: SavedSummary | null;
  selection_summaries: SelectionSummary[];
  notes: LibraryNote[];
  highlights: LibraryHighlight[];
  conversations: ConversationSummary[];
  transcript?: {
    language: string | null;
    segments: TranscriptSegment[];
  } | null;
}

export interface NotionExportResponse {
  page_id: string;
  page_url: string;
  title: string;
}
