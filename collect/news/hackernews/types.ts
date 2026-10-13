// What one hit of Algolia's search_by_date response looks like: only the fields we read.
export interface HnHit {
  objectID: string; // the story's HN id
  title: string;
  url?: string | null; // missing on Ask HN, Launch HN and other text posts
  story_text?: string | null; // HTML; on text posts (and sometimes alongside a url)
  author?: string | null;
  points?: number | null;
  created_at_i: number; // unix seconds, UTC
}

export interface HnSearchResponse {
  hits: HnHit[];
  nbPages: number;
  page: number;
}
