// How the map is shaded. Three measures, two kinds of scale (the colors are in globals.css):
//   items, serious   a count, in a heat scale: green for a little, yellow, orange, red, deep red for the most (five steps, the levels of a threat
//                    scale). The steps multiply (a log scale), not add: three countries have ten times the items of the rest, and on equal steps
//                    nearly everything else would be the first. The legend says what each step is in numbers.
//   change           against the period just before: red for more items than before, green for fewer, gray for about the same, three steps each
//                    way, the same distance each way (a ratio and its inverse).
// A country with nothing is blank (no fill), not green: "a little" and "nothing" must not look alike, and no item is not the same as safe.
import type { MapCountry } from '../../api/contract';
import { plural } from '../lib/format';
import type { Measure } from './params';

export const SEQUENTIAL_STEPS = 5;
export const MIN_TO_COMPARE = 20; // items in the two periods together: below it a ratio says nothing (2 against 1 is "double")
export const MIN_PREVIOUS_TOTAL = 200; // below it, over all countries, there is no earlier period to compare with (the analysis is too young)

export interface Step {
  cls: string;
  label: string;
}
export interface Legend {
  title: string;
  steps: Step[];
  note?: string;
}
export interface Shading {
  classOf(c: MapCountry): string; // the class of the country's path
  text(c: MapCountry): string; // its hover text
  legend: Legend;
}

// Where each step after the first begins, ascending. The steps multiply: each begins about the same number of times higher than the one before
// (a log scale, from the least to the most), because counts run from 1 to thousands, and on equal steps nearly every country would be in the
// first. Rounded to two figures, so a legend reads "56", not "55.6", and only the new ones are kept: few distinct values make fewer steps.
export function sequentialBreaks(values: number[], steps = SEQUENTIAL_STEPS): number[] {
  const v = values.filter((x) => x > 0);
  if (v.length === 0) return [];
  const lo = Math.min(...v);
  const hi = Math.max(...v);
  const out: number[] = [];
  for (let k = 1; k < steps; k++) {
    const b = Math.round(Number((lo * (hi / lo) ** (k / steps)).toPrecision(2)));
    if (b > (out.at(-1) ?? lo)) out.push(b);
  }
  return out;
}

// 1 (the least) to breaks.length + 1; 0 for nothing.
export const sequentialStep = (value: number, breaks: number[]): number => (value <= 0 ? 0 : 1 + breaks.filter((b) => value >= b).length);

function sequentialLegend(breaks: number[], title: string): Legend {
  const steps: Step[] = [];
  for (let i = 0; i <= breaks.length; i++) {
    const from = i === 0 ? 1 : breaks[i - 1]!;
    const to = breaks[i];
    steps.push({ cls: `s${i + 1}`, label: to === undefined ? `${from}+` : to - 1 > from ? `${from}–${to - 1}` : `${from}` });
  }
  return { title, steps };
}

// −3 … +3 (0 is about the same), or null when there are too few items to say.
export function changeStep(items: number, previous: number): number | null {
  if (items + previous < MIN_TO_COMPARE) return null;
  const r = previous === 0 ? Infinity : items / previous; // (the total is at least MIN_TO_COMPARE, so not both are 0)
  if (r >= 2) return 3;
  if (r >= 1.4) return 2;
  if (r >= 1.15) return 1;
  if (r > 1 / 1.15) return 0;
  if (r > 1 / 1.4) return -1;
  if (r > 1 / 2) return -2;
  return -3;
}

const CHANGE_CLASS: Record<number, string> = { [-3]: 'dn3', [-2]: 'dn2', [-1]: 'dn1', 0: 'd0', 1: 'dp1', 2: 'dp2', 3: 'dp3' };
const CHANGE_LABEL: Record<number, string> = { [-3]: 'half or less', [-2]: '−50% to −29%', [-1]: '−29% to −13%', 0: 'about the same', 1: '+15% to +40%', 2: '+40% to +100%', 3: 'double or more' };

const percent = (items: number, previous: number): string => {
  if (previous === 0) return 'none before';
  const p = Math.round(((items - previous) / previous) * 100);
  return `${p > 0 ? '+' : p < 0 ? '−' : ''}${Math.abs(p)}%`;
};

export const periodName = (days: number): string => (days === 1 ? 'today' : `the last ${days} days`);
const before = (days: number): string => (days === 1 ? 'the day before' : `the ${days} days before`);

// Is there an earlier period to compare with? (Only when the countries came back with `previous`.)
export const canCompare = (countries: MapCountry[]): boolean => countries.reduce((n, c) => n + (c.previous ?? 0), 0) >= MIN_PREVIOUS_TOTAL;

export function buildShading(countries: MapCountry[], measure: Measure, days: number): Shading {
  const base = (c: MapCountry) => `${c.name}: ${plural(c.items, 'item')}, ${c.important} rated 7 or more`;
  if (measure === 'change') {
    return {
      classOf: (c) => {
        const s = changeStep(c.items, c.previous ?? 0);
        return s === null ? 'none' : CHANGE_CLASS[s]!;
      },
      text: (c) => `${base(c)}; before: ${c.previous ?? 0} (${percent(c.items, c.previous ?? 0)})${changeStep(c.items, c.previous ?? 0) === null ? ', too few to compare' : ''}`,
      legend: {
        title: `Items, ${periodName(days)} vs ${before(days)}`,
        steps: [-3, -2, -1, 0, 1, 2, 3].map((s) => ({ cls: CHANGE_CLASS[s]!, label: CHANGE_LABEL[s]! })),
        note: `Blank: under ${MIN_TO_COMPARE} items in the two periods together, too few to say.`,
      },
    };
  }
  const value = (c: MapCountry) => (measure === 'serious' ? c.important : c.items);
  const breaks = sequentialBreaks(countries.map(value));
  return {
    classOf: (c) => {
      const s = sequentialStep(value(c), breaks);
      return s === 0 ? 'none' : `s${s}`;
    },
    text: base,
    legend: sequentialLegend(breaks, measure === 'serious' ? `Items rated 7 or more, ${periodName(days)}` : `Items kept, ${periodName(days)}`),
  };
}
