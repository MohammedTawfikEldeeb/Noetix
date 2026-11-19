export type Segment = {
  text: string;
  start_seconds: number;
  duration_seconds?: number | null;
};

export type PanelTab = 'Summary' | 'Transcript' | 'Notes' | 'Chat';
export type ExportDestination = 'obsidian' | 'notion';
export type ExportContentType = 'summary' | 'transcript';

export type VideoNote = {
  id: string;
  body: string;
  start_seconds: number | null;
  source_text?: string | null;
  instruction?: string | null;
  created_at?: string;
};

export type AnchorData = {
  exact: string;
  prefix: string;
  suffix: string;
};

export type HighlightColor = 'blue' | 'yellow' | 'green' | 'pink';

export type PageHighlight = {
  id: string;
  selected_text: string;
  start_seconds?: number | null;
  color?: HighlightColor;
  anchor_data?: AnchorData | null;
};
