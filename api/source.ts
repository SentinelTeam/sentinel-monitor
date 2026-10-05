// Where the API gets its data. Today: api/mock/source.ts. Later: a source that queries the database,
// returning the same shapes, so the routes and the report logic (api/reports.ts) don't change.
import type { OutsideItem, ReportStory, StoryDetail, StoryItem, TagScore, WeakStory } from './contract';
import type { Window } from './reports';

// A story as the source returns it; the report logic adds the rank and the new-evidence count.
export type StoryRow = Omit<ReportStory, 'rank' | 'newEvidence'>;
// A single-source story, with its tags so it can be filed under the right section.
export type WeakRow = WeakStory & { tags: TagScore[] };
export type StoryBase = Pick<StoryDetail, 'id' | 'title' | 'summary' | 'status' | 'firstSeen' | 'lastSeen' | 'tags'>;

export interface Source {
  name: string;
  // The date of the most recent period that has data, used when a request doesn't name one.
  latestDate(): Promise<string>;
  // Stories with 2+ independent sources and evidence in the window. evidencePerDay follows window.days.
  stories(w: Window): Promise<StoryRow[]>;
  // Stories with evidence in the window but one source so far.
  weak(w: Window): Promise<WeakRow[]>;
  // Relevant items published in the window that joined no story.
  outside(w: Window): Promise<OutsideItem[]>;
  // One story and all its items, or null if there's no such story.
  story(id: number): Promise<{ story: StoryBase; items: StoryItem[] } | null>;
}
