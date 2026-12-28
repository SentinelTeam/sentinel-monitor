// Which weeks GET /trends counts, and how its rows become the answer. No database here, so it is tested alone.
import { TOPIC_SCOPES } from '../../analyze/config';
import { tagLabel } from '../lib/tags';
import type { TrendsResponse } from './schemas';

// The least importance of each count. Nothing below 6 is kept (PIPELINE.stage2Pass), so 6 is every kept item.
export const THRESHOLDS = [6, 7, 8, 9];

// The first week that is shown. The three weeks before it hold about twice as many kept items as any week since, in every topic, so they
// would read as a fall that did not happen. The pipeline was starting then; what exactly made them higher was not established.
export const FIRST_WEEK = '2026-10-26';

const DAY = 86_400_000;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);

// The Mondays (UTC) of the last `count` weeks that are over at `now`, oldest first, none before FIRST_WEEK.
export function lastWeeks(count: number, now = new Date()): string[] {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const thisMonday = today - ((now.getUTCDay() + 6) % 7) * DAY;
  const weeks: string[] = [];
  for (let i = count; i >= 1; i--) weeks.push(iso(thisMonday - i * 7 * DAY));
  return weeks.filter((w) => w >= FIRST_WEEK);
}

// The day after a week's last day: the end of the period that is counted.
export const weekAfter = (monday: string): string => iso(Date.parse(`${monday}T00:00:00Z`) + 7 * DAY);

// One row of the count: the items of one topic, of one importance, published in one week.
export interface TrendRow {
  week: string; // its Monday
  topic: string;
  importance: number;
  items: number;
}

// Every topic, in the order of the analysis' own list, with a count for every week and threshold (0 where there is no row).
export function buildTrends(weeks: string[], rows: TrendRow[]): TrendsResponse {
  const at = new Map(weeks.map((w, i) => [w, i]));
  const topics = Object.keys(TOPIC_SCOPES).map((key) => ({
    key,
    name: tagLabel(key),
    counts: THRESHOLDS.map(() => weeks.map(() => 0)),
  }));
  const byKey = new Map(topics.map((t) => [t.key, t]));
  for (const r of rows) {
    const topic = byKey.get(r.topic);
    const w = at.get(r.week);
    if (!topic || w === undefined) continue;
    THRESHOLDS.forEach((least, i) => {
      if (r.importance >= least) topic.counts[i]![w]! += r.items;
    });
  }
  return { weeks, thresholds: THRESHOLDS, topics };
}
