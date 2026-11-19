/** One timed transcript line, matching backend `transcript_segments`. */
export type Segment = {
  text: string;
  start_seconds: number;
  duration_seconds?: number | null;
};

export type Transcript = {
  language: string | null;
  segments: Segment[];
};
