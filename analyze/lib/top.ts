// How many points or storylines go in the top of a report (PIPELINE.reportTop, weeklyTopicTop, weeklyTop in config.ts). Plain code:
// these rules say how many and which may be chosen; the model only puts them in order and leaves out repeats of one development.

export interface Scored {
  id: string;
  severity: number; // the highest importance among its items
}

const bySeverity = <T extends Scored>(all: T[]): T[] => [...all].sort((a, b) => b.severity - a.severity); // stable: ties keep the order given

// By a bar: everything at `bar` or above. When fewer than `min` reach it, the `min` most severe; never more than `max`.
export function overBar<T extends Scored>(all: T[], rule: { bar: number; min: number; max: number }): T[] {
  const reach = all.filter((x) => x.severity >= rule.bar).length;
  return bySeverity(all).slice(0, Math.min(rule.max, Math.max(reach, rule.min)));
}

const median = (ns: number[]): number => {
  const s = [...ns].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length === 0 ? 0 : s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
};

// Scaled against the weeks before: `base` in a usual week, more in a heavy one and fewer in a quiet one, in proportion to how many
// storylines reach the bar this week (`now`) against the median of the earlier weeks (`before`). Between `min` and `max`.
// With no earlier week to compare with (or none that had a storyline at the bar): `base`.
export function scaledCount(now: number, before: number[], rule: { base: number; min: number; max: number }): number {
  const usual = median(before);
  const n = usual > 0 ? Math.round((rule.base * now) / usual) : rule.base;
  return Math.min(rule.max, Math.max(rule.min, n));
}

// The `n` that may be chosen for a scaled top: those at the bar, or everything when fewer than `n` reach it.
export function poolFor<T extends Scored>(all: T[], bar: number, n: number): T[] {
  const reach = all.filter((x) => x.severity >= bar);
  return bySeverity(reach.length >= n ? reach : all);
}

// The model's order, kept to what it was allowed to choose and to `n`. An answer with none of them: the first `n` allowed, most severe first.
export function orderTop(asked: string[], allowed: Scored[], n = allowed.length): string[] {
  const ids = new Set(allowed.map((x) => x.id));
  const kept = [...new Set(asked.filter((id) => ids.has(id)))].slice(0, n);
  return kept.length ? kept : allowed.slice(0, n).map((x) => x.id);
}

// A scaled top after the model chose: when its answer has fewer than `min` (it left repeats out, or answered short), the most severe
// candidates it did not choose are added at the end, so the top never has fewer than `min` while there are candidates. Unlike fillToMin,
// a candidate the model did not choose may come in: it chose `n` among more, so one it did not choose is not known to be a repeat.
export function fillFromPool(top: string[], pool: Scored[], min: number): string[] {
  const chosen = new Set(top);
  const next = bySeverity(pool.filter((x) => !chosen.has(x.id))).map((x) => x.id);
  return [...top, ...next.slice(0, Math.max(0, min - top.length))];
}

// A top by a bar after the model left repeats out: when that takes it under `min`, the next most severe that were not candidates are
// added at the end, so the top never has fewer than `min` while there is something to show.
export function fillToMin(top: string[], candidates: Scored[], all: Scored[], min: number): string[] {
  const offered = new Set(candidates.map((x) => x.id));
  const next = bySeverity(all.filter((x) => !offered.has(x.id))).map((x) => x.id);
  return [...top, ...next.slice(0, Math.max(0, min - top.length))];
}
