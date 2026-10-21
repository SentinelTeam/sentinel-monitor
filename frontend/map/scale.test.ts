import { describe, expect, it } from 'vitest';
import type { MapCountry } from '../../api/contract';
import { buildShading, LEVEL_LABEL } from './scale';

const c = (
  code: string,
  level: MapCountry['level'],
  items = 10,
  sources = 0,
  headline: string | null = null,
  numeric: string | null = '1',
): MapCountry => ({
  code,
  numeric,
  name: code,
  items,
  level,
  maxImportance: 9,
  sources,
  headline,
});
const countries = [
  c('IRN', 'critical', 1038, 41, 'IRGC mines tankers', '364'),
  c('GBR', 'high', 457, 3, 'A headline', '826'),
  c('FJI', 'low', 1, 0, null, '242'),
  c('MLT', 'low', 4, 0, null, '470'),
];
const rules = { days: 7, criticalSources: 5, criticalDays: 3, countries };

describe('buildShading', () => {
  const s = buildShading(rules);

  it('gives each level its own class', () => {
    expect(s.classOf(c('IRN', 'critical'))).toBe('lv-critical');
    expect(s.classOf(c('IRN', 'high'))).toBe('lv-high');
    expect(s.classOf(c('IRN', 'medium'))).toBe('lv-medium');
    expect(s.classOf(c('IRN', 'low'))).toBe('lv-low');
  });

  it('says the level, the item that set it and the numbers on hover, and the sources only for Critical', () => {
    expect(s.text(countries[0]!)).toBe(
      'IRN: Critical\nIRGC mines tankers\n1,038 items kept, 41 sources rate one 9–10 in the last 3 days',
    );
    expect(s.text(countries[1]!)).toBe('GBR: High\nA headline\n457 items kept');
    expect(s.text(countries[2]!)).toBe('FJI: Low\n1 item kept');
  });

  it('has a short label for a link', () => {
    expect(s.label(countries[0]!)).toBe('IRN: Critical');
  });

  it('lists the levels from the least, with the rule of each in words, and the numbers of Critical from the API', () => {
    expect(s.legend.steps.map((x) => x.label)).toEqual(Object.values(LEVEL_LABEL));
    expect(s.legend.steps.map((x) => x.cls)).toEqual(['lv-low', 'lv-medium', 'lv-high', 'lv-critical']);
    expect(s.legend.steps[3]?.detail).toBe('5+ sources rate one 9–10 in the last 3 days');
    expect(s.legend.title).toBe('Severity, the last 7 days');
  });

  it('says today for a period of one day', () => {
    const day = buildShading({ days: 1, criticalSources: 5, criticalDays: 1, countries });
    expect(day.legend.title).toBe('Severity, today');
    expect(day.legend.steps[3]?.detail).toBe('5+ sources rate one 9–10 today');
  });

  it('counts the countries of each level, and only the ones the map has an outline for when it is told which', () => {
    expect(s.legend.steps.map((x) => x.count)).toEqual([2, 0, 1, 1]); // low, medium, high, critical
    const drawn = buildShading(rules, [], new Set(['364', '826', '242'])); // no outline for Malta
    expect(drawn.legend.steps.map((x) => x.count)).toEqual([1, 0, 1, 1]);
  });
});

describe('the filter by level', () => {
  it('shows every country when no level is picked', () => {
    const s = buildShading(rules);
    expect(countries.every((x) => s.shown(x))).toBe(true);
    expect(countries.map((x) => s.classOf(x))).toEqual(['lv-critical', 'lv-high', 'lv-low', 'lv-low']);
  });

  it('leaves the other levels pale (dim) and not shown: only the ones picked keep their color', () => {
    const s = buildShading(rules, ['high', 'critical']);
    expect(countries.map((x) => s.shown(x))).toEqual([true, true, false, false]);
    expect(countries.map((x) => s.classOf(x))).toEqual(['lv-critical', 'lv-high', 'dim', 'dim']);
  });

  it('does not change the counts of the legend: they say what each level would show', () => {
    expect(buildShading(rules, ['critical']).legend.steps.map((x) => x.count)).toEqual([2, 0, 1, 1]);
  });
});
