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

// The four reports in the Reports menu. AI daily and AI weekly are Daily and Weekly filtered to the AI tag.
export type ReportKey = 'daily' | 'weekly' | 'ai-daily' | 'ai-weekly';
export const REPORTS: { key: ReportKey; label: string; period: Period; tag?: string }[] = [
  { key: 'daily', label: 'Daily', period: 'daily' },
  { key: 'weekly', label: 'Weekly', period: 'weekly' },
  { key: 'ai-daily', label: 'AI daily', period: 'daily', tag: 'ai' },
  { key: 'ai-weekly', label: 'AI weekly', period: 'weekly', tag: 'ai' },
];

export function reportKeyOf(period: Period, tag: string | undefined): ReportKey {
  return tag === 'ai' ? (period === 'daily' ? 'ai-daily' : 'ai-weekly') : period;
}

// "Daily", "AI weekly" (the AI reports, as named in the Reports menu), "Daily · Iran" for other tags.
export function reportTitle(period: Period, tag: { id: string; label: string } | null): string {
  const base = period === 'daily' ? 'Daily' : 'Weekly';
  if (tag?.id === 'ai') return `AI ${base.toLowerCase()}`;
  return tag ? `${base} · ${tag.label}` : base;
}

// Links for the Reports menu that keep the date and the layout the reader is on.
export function reportLinks(s: Pick<ReportState, 'date' | 'view' | 'weak'>): Record<ReportKey, string> {
  const links = {} as Record<ReportKey, string>;
  for (const r of REPORTS)
    links[r.key] = reportHref(r.period, { date: s.date, view: s.view, weak: s.weak, tag: r.tag });
  return links;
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
