// The numbers behind one topic's chart: its bars, and how last week compares with the weeks before. No drawing here, so it is tested alone.

// The chart's own units (the SVG's viewBox): the bars stand on y = BASE and the tallest reaches y = TOP.
export const WIDTH = 360;
export const TOP = 14;
export const BASE = 114;
const GAP = 8; // between two bars

export interface Bar {
  x: number;
  y: number;
  width: number;
  height: number;
  last: boolean; // the newest week, drawn darker
}

// One bar per week, the tallest possible being `max` items. A week with items always shows at least a sliver.
export function bars(counts: number[], max: number): Bar[] {
  const step = WIDTH / Math.max(1, counts.length);
  const width = Math.max(2, Math.min(30, step - GAP));
  return counts.map((n, i) => {
    const height = n > 0 ? Math.max(2, Math.round((n / Math.max(1, max)) * (BASE - TOP))) : 0;
    return {
      x: Math.round(i * step + (step - width) / 2),
      y: BASE - height,
      width,
      height,
      last: i === counts.length - 1,
    };
  });
}

// How many weeks last week is compared with, when there are that many.
export const COMPARED = 4;

export interface Change {
  before: number; // the average of the weeks before, rounded
  percent: number | null; // last week against that average; null when the weeks before had nothing
}

// Last week against the average of the (up to four) weeks before it; null with no week before.
export function change(counts: number[]): Change | null {
  const earlier = counts.slice(0, -1).slice(-COMPARED);
  if (earlier.length === 0) return null;
  const before = earlier.reduce((a, b) => a + b, 0) / earlier.length;
  const last = counts.at(-1)!;
  return { before: Math.round(before), percent: before > 0 ? Math.round(((last - before) / before) * 100) : null };
}

// "+15%", "−28%", "0%".
export const percentLabel = (p: number): string => `${p > 0 ? '+' : p < 0 ? '−' : ''}${Math.abs(p)}%`;
