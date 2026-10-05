// Page state lives in the URL, so any view can be shared or bookmarked.
//   /daily?date=2026-10-05&tag=ai&view=grid&weak=1
//   /story/60?from=weekly&tag=ai&date=2026-10-05   (where "← back" goes)
import type { Period } from '../../api/contract';

export interface ReportState {
  date?: string; // omitted: the latest period with data
  tag?: string;
  view?: 'list' | 'grid';
  weak?: boolean;
}

type Params = Record<string, string | string[] | undefined>;

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || undefined;

export function readReportState(p: Params): ReportState {
  const date = one(p.date);
  return {
    date: date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : undefined,
    tag: one(p.tag),
    view: one(p.view) === 'grid' ? 'grid' : 'list',
    weak: one(p.weak) === '1',
  };
}

export function reportHref(period: Period, s: ReportState): string {
  const q = new URLSearchParams();
  if (s.date) q.set('date', s.date);
  if (s.tag) q.set('tag', s.tag);
  if (s.view === 'grid') q.set('view', 'grid');
  if (s.weak) q.set('weak', '1');
  const qs = q.toString();
  return `/${period}${qs ? `?${qs}` : ''}`;
}

export interface StoryFrom {
  period: Period;
  tag?: string;
  date?: string;
}

export function storyHref(id: number, from: StoryFrom): string {
  const q = new URLSearchParams({ from: from.period });
  if (from.tag) q.set('tag', from.tag);
  if (from.date) q.set('date', from.date);
  return `/story/${id}?${q}`;
}

export function readStoryFrom(p: Params): StoryFrom {
  const s = readReportState(p);
  return { period: one(p.from) === 'weekly' ? 'weekly' : 'daily', tag: s.tag, date: s.date };
}
