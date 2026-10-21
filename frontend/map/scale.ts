// How the map is shaded: a count in a heat scale, green for a little, yellow, orange, red, deep red for the most (five steps, the levels of a
// threat scale; the colors are in globals.css). The steps multiply (a log scale), not add: three countries have ten times the items of the
// rest, and on equal steps nearly everything else would be the first. The legend says what each step is in numbers. Two measures use it: how
// many items, and how many of them are rated 7 or more. A country with nothing is blank (no fill), not green: "a little" and "nothing" must
// not look alike, and no item is not the same as safe.
import type { MapCountry } from '../../api/contract';
import { plural } from '../lib/format';
import type { Measure } from './params';

export const SEQUENTIAL_STEPS = 5;

export interface Step {
  cls: string;
  label: string;
}
export interface Legend {
  title: string;
  steps: Step[];
}
export interface Shading {
  classOf(c: MapCountry): string; // the class of the country's path
  text(c: MapCountry): string; // its hover text
  legend: Legend;
}

// Where each step after the first begins, ascending. The steps multiply: each begins about the same number of times higher than the one before
// (a log scale, from the least to the most), because counts run from 1 to thousands. Rounded to two figures, so a legend reads "57", not
// "56.6", and only the new ones are kept: few distinct values make fewer steps.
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

function legendOf(breaks: number[], title: string): Legend {
  const steps: Step[] = [];
  for (let i = 0; i <= breaks.length; i++) {
    const from = i === 0 ? 1 : breaks[i - 1]!;
    const to = breaks[i];
    steps.push({ cls: `s${i + 1}`, label: to === undefined ? `${from}+` : to - 1 > from ? `${from}–${to - 1}` : `${from}` });
  }
  return { title, steps };
}

export const periodName = (days: number): string => (days === 1 ? 'today' : `the last ${days} days`);

export function buildShading(countries: MapCountry[], measure: Measure, days: number): Shading {
  const value = (c: MapCountry) => (measure === 'serious' ? c.important : c.items);
  const breaks = sequentialBreaks(countries.map(value));
  return {
    classOf: (c) => {
      const s = sequentialStep(value(c), breaks);
      return s === 0 ? 'none' : `s${s}`;
    },
    text: (c) => `${c.name}: ${plural(c.items, 'item')}, ${c.important} rated 7 or more`,
    legend: legendOf(breaks, measure === 'serious' ? `Items rated 7 or more, ${periodName(days)}` : `Items kept, ${periodName(days)}`),
  };
}
