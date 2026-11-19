export type SummarySectionType =
  | 'overview'
  | 'takeaways'
  | 'evidence'
  | 'conclusion'
  | 'chapters'
  | 'generic';

export type SummarySection = {
  id: string;
  type: SummarySectionType;
  title: string;
  badge?: string;
  lines: string[];
};

export type ParsedDocument = {
  title: string | null;
  body: string;
};
