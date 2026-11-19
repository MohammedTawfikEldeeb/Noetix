import type { HighlightColor, PageHighlight } from '../../../shared/types/common.types';

export type WebPage = {
  url: string;
  title: string;
  type: 'webpage';
};

export type WebPageTab = 'Highlights' | 'Summary' | 'Notes' | 'Chat';

export type WebPageAnchor = {
  exact: string;
  prefix: string;
  suffix: string;
};

export type WebPageHighlight = {
  id: string;
  selected_text: string;
  color: HighlightColor;
  anchor_data: WebPageAnchor | null;
};

export type WebPageNote = {
  id: string;
  body: string;
  source_text?: string | null;
  created_at?: string;
};

export type WebPageMessage = {
  role: 'user' | 'assistant';
  body: string;
};

export type WebPageData = {
  id: string;
  page_id: string;
  url: string;
  title: string;
  extracted_text: string;
  text_sha256: string;
  summary: { id: string; text: string } | null;
  selection_summaries: { id: string; text: string; selected_text: string }[];
  notes: WebPageNote[];
  highlights: PageHighlight[];
  conversations: { id: string; title?: string }[];
};
