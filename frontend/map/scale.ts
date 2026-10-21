// How the map is shaded: by how severe a country is (api/map-level.ts decides, from its items; this only dresses the answer). Four levels,
// the colors of a threat scale: green for Low, yellow for Medium, orange for High, deep red for Critical (the colors are in globals.css). A
// country with nothing is blank, not green: no item is not the same as safe.
import type { MapCountry, MapResponse } from '../../api/contract';
import { plural } from '../lib/format';

type Level = MapCountry['level'];

export interface Step {
  cls: string;
  label: string;
  detail: string; // the rule, in words
}
export interface Legend {
  title: string;
  steps: Step[]; // from the least severe
}
export interface Shading {
  classOf(c: MapCountry): string; // the class of the country's path
  label(c: MapCountry): string; // a short name for a link: "Iran: Critical"
  text(c: MapCountry): string; // the hover text: the level, the item that set it, and the numbers
  legend: Legend;
}

export const LEVEL_LABEL: Record<Level, string> = { low: 'Low', medium: 'Medium', high: 'High', critical: 'Critical' };

export const periodName = (days: number): string => (days === 1 ? 'today' : `the last ${days} days`);

export function buildShading(map: Pick<MapResponse, 'days' | 'criticalSources' | 'criticalDays'>): Shading {
  const recent = map.criticalDays === 1 ? 'today' : `in the last ${map.criticalDays} days`;
  const label = (c: MapCountry) => `${c.name}: ${LEVEL_LABEL[c.level]}`;
  return {
    classOf: (c) => `lv-${c.level}`,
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
      steps: [
        { cls: 'lv-low', label: LEVEL_LABEL.low, detail: 'highest item rated 6' },
        { cls: 'lv-medium', label: LEVEL_LABEL.medium, detail: 'highest item rated 7–8' },
        { cls: 'lv-high', label: LEVEL_LABEL.high, detail: 'an item rated 9–10' },
        { cls: 'lv-critical', label: LEVEL_LABEL.critical, detail: `${map.criticalSources}+ sources rate one 9–10 ${recent}` },
      ],
    },
  };
}
