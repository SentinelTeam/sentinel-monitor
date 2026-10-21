// How the map is shaded: by how severe a country is (api/map-level.ts decides, from its items; this only dresses the answer). Four levels,
// the colors of a threat scale: green for Low, yellow for Medium, orange for High, deep red for Critical (the colors are in globals.css). A
// country with nothing is blank, not green: no item is not the same as safe.
import type { MapCountry, MapResponse } from '../../api/contract';
import { LEVELS, type Level } from '../../api/map-level';
import { plural } from '../lib/format';

export interface Step {
  level: Level;
  cls: string;
  label: string;
  detail: string; // the rule, in words
  count: number; // countries of this level that are on the map
}
export interface Legend {
  title: string;
  steps: Step[]; // from the least severe
}
export interface Shading {
  classOf(c: MapCountry): string; // the class of the country's path: its level, or "dim" when the filter leaves it out
  shown(c: MapCountry): boolean; // is it one of the levels shown
  label(c: MapCountry): string; // a short name for a link: "Iran: Critical"
  text(c: MapCountry): string; // the hover text: the level, the item that set it, and the numbers
  legend: Legend;
}

export const LEVEL_LABEL: Record<Level, string> = { low: 'Low', medium: 'Medium', high: 'High', critical: 'Critical' };

export const periodName = (days: number): string => (days === 1 ? 'today' : `the last ${days} days`);

// `levels`: the ones shown (none: all). `drawn`: the ISO numbers the map has an outline for, so the counts are of what can be seen.
export function buildShading(
  map: Pick<MapResponse, 'days' | 'criticalSources' | 'criticalDays' | 'countries'>,
  levels: Level[] = [],
  drawn?: ReadonlySet<string>,
): Shading {
  const shown = (c: MapCountry) => levels.length === 0 || levels.includes(c.level);
  const count = (level: Level) =>
    map.countries.filter((c) => c.level === level && (!drawn || (c.numeric !== null && drawn.has(c.numeric)))).length;
  const recent = map.criticalDays === 1 ? 'today' : `in the last ${map.criticalDays} days`;
  const label = (c: MapCountry) => `${c.name}: ${LEVEL_LABEL[c.level]}`;
  return {
    classOf: (c) => (shown(c) ? `lv-${c.level}` : 'dim'),
    shown,
    label,
    text: (c) =>
      [
        label(c),
        c.headline,
        `${plural(c.items, 'item')} kept${c.level === 'critical' ? `, ${c.sources} sources rate one 9–10 ${recent}` : ''}`,
      ]
        .filter(Boolean)
        .join('\n'),
    legend: {
      title: `Severity, ${periodName(map.days)}`,
      steps: LEVELS.map((level) => ({
        level,
        cls: `lv-${level}`,
        label: LEVEL_LABEL[level],
        detail: {
          low: 'highest item rated 6',
          medium: 'highest item rated 7–8',
          high: 'an item rated 9–10',
          critical: `${map.criticalSources}+ sources rate one 9–10 ${recent}`,
        }[level],
        count: count(level),
      })),
    },
  };
}
