// Turning what a source returns into a report or a story page: periods, ranking, sections, support.
// Pure logic: it stays the same when the mock source is replaced by the database.
import type {
  Concentration,
  Period,
  Report,
  ReportStory,
  Section,
  SourceType,
  StoryDetail,
  StoryItem,
  TagScore,
} from './contract';
import type { Source, StoryBase, StoryRow } from './source';
import { tag } from './tags';

export const CUTOFF_HOUR_UTC = 6; // a day runs 06:00 → 06:00 UTC
export const LOW_RELEVANCE = 7; // with a tag filter, stories where that tag scores lower are folded
const WEAK_PER_SECTION = 5;
const CONCENTRATION_MIN_ITEMS = 4; // below this, "2 of 3 items from one source" says nothing
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

// ── periods ─────────────────────────────────────────────────────────────

export interface Window {
  period: Period;
  date: string; // YYYY-MM-DD, the day the period ends on
  start: Date;
  end: Date; // exclusive
  days: string[]; // oldest first, each named after the date it ends on
}

// The period that ends at 06:00 UTC on `date`: one day for daily, seven for weekly.
export function windowFor(period: Period, date: string): Window {
  const end = new Date(`${date}T${String(CUTOFF_HOUR_UTC).padStart(2, '0')}:00:00Z`);
  const n = period === 'daily' ? 1 : 7;
  const days = Array.from({ length: n }, (_, i) => isoDate(new Date(end.getTime() - (n - 1 - i) * DAY_MS)));
  return { period, date, start: new Date(end.getTime() - n * DAY_MS), end, days };
}

// The date of the latest cutoff that has passed: today after 06:00 UTC, yesterday before.
export function latestCutoffDate(now = new Date()): string {
  return isoDate(new Date(now.getTime() - CUTOFF_HOUR_UTC * HOUR_MS));
}

// Which day a moment belongs to: the date of the 06:00 cutoff that closes it.
export function dayOf(time: string | Date): string {
  return isoDate(new Date(new Date(time).getTime() + (24 - CUTOFF_HOUR_UTC) * HOUR_MS));
}

const isoDate = (d: Date) => d.toISOString().slice(0, 10);

// ── reports ─────────────────────────────────────────────────────────────

interface SectionHead {
  key: string;
  label: string;
  kind: Section['kind'];
}

// Rank and group a period's stories.
//   Order: the story's highest tag relevance (with a filter: that tag's), then independent sources,
//   then new evidence. Rank numbers run across the whole report.
//   Sections: each story sits under its top tag. With a filter, under its next tag instead; stories
//   where the filtered tag scores below 7 go to a last, low-relevance section.
//   Weekly lists only stories active on 2+ days; the others are counted per section.
export async function buildReport(source: Source, w: Window, tagId: string | null, withWeak: boolean): Promise<Report> {
  // The weak list can be long (weekly: thousands); a database source may want a count-only path.
  const [all, weakAll, outsideAll, latest] = await Promise.all([
    source.stories(w),
    source.weak(w),
    source.outside(w),
    source.latestDate(),
  ]);

  const matches = (tags: { id: string }[]) => tagId === null || tags.some((t) => t.id === tagId);
  const score = (tags: TagScore[]) =>
    tagId === null ? Math.max(0, ...tags.map((t) => t.relevance)) : (tags.find((t) => t.id === tagId)?.relevance ?? 0);
  const newEvidence = (s: StoryRow) => s.evidencePerDay.at(-1) ?? 0;
  const activeDays = (s: StoryRow) => s.evidencePerDay.filter((n) => n > 0).length;

  const sectionOf = (tags: TagScore[]): SectionHead => {
    if (tagId !== null && score(tags) < LOW_RELEVANCE) {
      return {
        key: '_low-relevance',
        label: `${tag(tagId).label} relevance below ${LOW_RELEVANCE}`,
        kind: 'low-relevance',
      };
    }
    const top = topTag(tagId === null ? tags : tags.filter((t) => t.id !== tagId));
    if (!top) return { key: '_no-other-tag', label: tagId === null ? 'No tag' : 'No second tag', kind: 'no-other-tag' };
    return { key: top.id, label: top.label, kind: 'tag' };
  };

  const stories = all.filter((s) => matches(s.tags));
  const ranked = stories
    .slice()
    .sort(
      (a, b) =>
        score(b.tags) - score(a.tags) ||
        b.newsSources + b.socialSources - (a.newsSources + a.socialSources) ||
        newEvidence(b) - newEvidence(a) ||
        a.id - b.id,
    );
  const listed = w.period === 'weekly' ? ranked.filter((s) => activeDays(s) >= 2) : ranked;

  const sections = new Map<string, Section>();
  listed.forEach((s, i) => {
    const head = sectionOf(s.tags);
    const section = sections.get(head.key) ?? {
      ...head,
      total: 0,
      oneDayOnly: 0,
      stories: [],
      weak: withWeak ? { total: 0, stories: [] } : null,
    };
    const row: ReportStory = { ...s, rank: i + 1, newEvidence: newEvidence(s) };
    section.stories.push(row);
    section.total += 1;
    sections.set(head.key, section);
  });
  if (w.period === 'weekly') {
    for (const s of ranked)
      if (activeDays(s) < 2) {
        const section = sections.get(sectionOf(s.tags).key);
        if (section) section.oneDayOnly += 1;
      }
  }

  const weak = weakAll.filter((s) => matches(s.tags));
  if (withWeak) {
    for (const s of weak.slice().sort((a, b) => b.lastSeen.localeCompare(a.lastSeen))) {
      const section = sections.get(sectionOf(s.tags).key);
      if (!section?.weak) continue; // a section with no listed stories isn't shown
      section.weak.total += 1;
      if (section.weak.stories.length < WEAK_PER_SECTION) {
        const { tags: _tags, ...row } = s;
        section.weak.stories.push(row);
      }
    }
  }

  // Map keeps insertion order, which is best rank first; low relevance goes last.
  const ordered = [...sections.values()].sort(
    (a, b) => Number(a.kind === 'low-relevance') - Number(b.kind === 'low-relevance'),
  );

  const tagCounts = new Map<string, { tag: { id: string; label: string }; stories: number }>();
  for (const s of all)
    for (const t of s.tags) {
      const entry = tagCounts.get(t.id) ?? { tag: { id: t.id, label: t.label }, stories: 0 };
      entry.stories += 1;
      tagCounts.set(t.id, entry);
    }

  return {
    period: w.period,
    date: w.date,
    latest,
    window: { start: w.start.toISOString(), end: w.end.toISOString() },
    days: w.days,
    tag: tagId === null ? null : tag(tagId),
    counts: { stories: stories.length, weak: weak.length },
    tags: [...tagCounts.values()].sort((a, b) => b.stories - a.stories || a.tag.label.localeCompare(b.tag.label)),
    sections: ordered,
    outside: {
      total: outsideAll.length,
      items: outsideAll
        .filter((o) => o.score >= 7)
        .sort((a, b) => b.score - a.score || b.publishedAt.localeCompare(a.publishedAt)),
    },
  };
}

// The highest-scoring tag; on a tie, the one listed first.
function topTag(tags: TagScore[]): TagScore | undefined {
  return tags.reduce<TagScore | undefined>((best, t) => (!best || t.relevance > best.relevance ? t : best), undefined);
}

// ── story page ──────────────────────────────────────────────────────────

// A story with its items, plus everything the support panel shows, computed from the items.
export function storyDetail(story: StoryBase, items: StoryItem[]): StoryDetail {
  const sorted = items.slice().sort((a, b) => a.publishedAt.localeCompare(b.publishedAt) || a.id.localeCompare(b.id));
  const evidence = sorted.filter((i) => i.role === 'evidence');

  const bySourceMap = new Map<string, { source: string; sourceType: SourceType; items: number }>();
  for (const i of sorted) {
    const entry = bySourceMap.get(i.source) ?? { source: i.source, sourceType: i.sourceType, items: 0 };
    entry.items += 1;
    bySourceMap.set(i.source, entry);
  }
  const bySource = [...bySourceMap.values()].sort((a, b) => b.items - a.items || a.source.localeCompare(b.source));

  // Independent sources count evidence only: restatements don't back anything new.
  const evidenceSources = new Map(evidence.map((i) => [i.source, i.sourceType]));
  const types = [...evidenceSources.values()];

  const perDay = new Map<string, number>();
  for (const i of evidence) perDay.set(i.publishedAt.slice(0, 10), (perDay.get(i.publishedAt.slice(0, 10)) ?? 0) + 1);
  const evidencePerDay: { date: string; count: number }[] = [];
  const first = evidence[0],
    last = evidence.at(-1);
  if (first && last) {
    for (
      let d = new Date(`${first.publishedAt.slice(0, 10)}T00:00:00Z`);
      isoDate(d) <= last.publishedAt.slice(0, 10);
      d = new Date(d.getTime() + DAY_MS)
    ) {
      evidencePerDay.push({ date: isoDate(d), count: perDay.get(isoDate(d)) ?? 0 });
    }
  }

  return {
    ...story,
    support: {
      newsSources: types.filter((t) => t === 'news').length,
      socialSources: types.filter((t) => t === 'social').length,
      items: sorted.length,
      evidence: evidence.length,
      restatements: sorted.length - evidence.length,
      bySource,
      concentration: concentration(bySource, sorted.length),
      evidencePerDay,
      activeDays: perDay.size,
    },
    items: sorted,
  };
}

export function concentration(bySource: { source: string; items: number }[], totalItems: number): Concentration | null {
  const top = bySource[0];
  if (!top || totalItems < CONCENTRATION_MIN_ITEMS || top.items * 2 < totalItems) return null;
  return { source: top.source, items: top.items, totalItems };
}
