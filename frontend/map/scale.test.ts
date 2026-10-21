import { describe, expect, it } from 'vitest';
import type { MapCountry } from '../../api/contract';
import { buildShading, LEVEL_LABEL } from './scale';

const c = (code: string, level: MapCountry['level'], items = 10, sources = 0, headline: string | null = null): MapCountry => ({
  code, numeric: null, name: code, items, level, maxImportance: 9, sources, headline,
});
const rules = { days: 7, criticalSources: 5, criticalDays: 3 };

describe('buildShading', () => {
  const s = buildShading(rules);

  it('gives each level its own class', () => {
    expect(s.classOf(c('IRN', 'critical'))).toBe('lv-critical');
    expect(s.classOf(c('IRN', 'high'))).toBe('lv-high');
    expect(s.classOf(c('IRN', 'medium'))).toBe('lv-medium');
    expect(s.classOf(c('IRN', 'low'))).toBe('lv-low');
  });

  it('says the level, the item that set it and the numbers on hover, and the sources only for Critical', () => {
    expect(s.text(c('IRN', 'critical', 1038, 41, 'IRGC mines tankers'))).toBe('IRN: Critical\nIRGC mines tankers\n1,038 items kept, 41 sources rate one 9–10 in the last 3 days');
    expect(s.text(c('GBR', 'high', 457, 3, 'A headline'))).toBe('GBR: High\nA headline\n457 items kept');
    expect(s.text(c('FJI', 'low', 1, 0, null))).toBe('FJI: Low\n1 item kept');
  });

  it('has a short label for a link', () => {
    expect(s.label(c('IRN', 'critical'))).toBe('IRN: Critical');
  });

  it('lists the levels from the least, with the rule of each in words, and the numbers of Critical from the API', () => {
    expect(s.legend.steps.map((x) => x.label)).toEqual(Object.values(LEVEL_LABEL));
    expect(s.legend.steps.map((x) => x.cls)).toEqual(['lv-low', 'lv-medium', 'lv-high', 'lv-critical']);
    expect(s.legend.steps[3]?.detail).toBe('5+ sources rate one 9–10 in the last 3 days');
    expect(s.legend.title).toBe('Severity, the last 7 days');
  });

  it('says today for a period of one day', () => {
    const day = buildShading({ days: 1, criticalSources: 5, criticalDays: 1 });
    expect(day.legend.title).toBe('Severity, today');
    expect(day.legend.steps[3]?.detail).toBe('5+ sources rate one 9–10 today');
  });
});
