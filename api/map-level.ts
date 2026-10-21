// How severe a country is, for the map: the way an alert would be decided, from its items of the period. Importance (1 to 10) is the model's
// judgement of one item, and nearly every busy country has an item rated 9 or 10, so the highest importance alone makes a third of the map
// Critical. What tells them apart is whether several independent sources say it, and whether it is recent:
//   critical  CRITICAL_SOURCES or more independent sources rated an item 9 or 10 in the last CRITICAL_DAYS days (or the period, if shorter)
//   high      an item rated 9 or 10 in the period, said by fewer sources or earlier
//   medium    the highest item is rated 7 or 8
//   low       the highest item is rated 6, the least that is kept (stage 2 keeps nothing below it)
// A country with no item has no level at all. "Independent source" is a distinct outlet (the domain of the link), subreddit, account or board:
// two stories about different things in one country still back each other up, which only grouping items into events would fix.
export const LEVELS = ['low', 'medium', 'high', 'critical'] as const;
export type Level = (typeof LEVELS)[number];

export const CRITICAL_SOURCES = 5;
export const CRITICAL_DAYS = 3;

// The days that count as recent for a period of `days`.
export const recentDays = (days: number): number => Math.min(days, CRITICAL_DAYS);

export interface Evidence {
  maxImportance: number; // the highest importance of the country's items in the period
  rated9: number; // how many items are rated 9 or 10 in the period
  sources: number; // independent sources that rated an item 9 or 10 in the recent days
}

export function levelOf(e: Evidence): Level {
  if (e.sources >= CRITICAL_SOURCES) return 'critical';
  if (e.rated9 >= 1) return 'high';
  if (e.maxImportance >= 7) return 'medium';
  return 'low';
}
