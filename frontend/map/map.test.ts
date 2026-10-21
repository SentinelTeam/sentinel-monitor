import { describe, expect, it } from 'vitest';
import { worldShapes } from './geo';
import { mapHref, parseView, toggleLevel } from './params';

describe('worldShapes', () => {
  const shapes = worldShapes();

  it('draws the countries by their ISO number, which is how the API names them', () => {
    expect(shapes.find((s) => s.numeric === '364')).toMatchObject({ name: 'Iran' }); // IRN
    expect(shapes.find((s) => s.numeric === '840')).toMatchObject({ name: 'United States of America' }); // USA
    expect(shapes.every((s) => s.d.startsWith('M'))).toBe(true);
  });

  it('leaves out Antarctica', () => {
    expect(shapes.some((s) => s.name === 'Antarctica')).toBe(false);
  });
});

describe('the address of the map', () => {
  it('reads the period, the levels and the country, and falls back to the defaults for anything else (an old ?by= is ignored)', () => {
    expect(parseView({})).toEqual({ days: 7, levels: [], country: null });
    expect(parseView({ days: '30', level: 'high,critical', country: 'IRN' })).toEqual({ days: 30, levels: ['high', 'critical'], country: 'IRN' });
    expect(parseView({ days: '5', by: 'serious', country: 'iran' })).toEqual({ days: 7, levels: [], country: null });
    expect(parseView({ days: ['3', '7'] }).days).toBe(3);
  });

  it('keeps the levels in their order, drops what is not a level, and takes all four as no filter', () => {
    expect(parseView({ level: 'critical,low,nonsense' }).levels).toEqual(['low', 'critical']);
    expect(parseView({ level: 'critical,high,medium,low' }).levels).toEqual([]);
    expect(parseView({ level: 'nonsense' }).levels).toEqual([]);
  });

  it('writes only what is not the default, so the plain page keeps its plain address', () => {
    expect(mapHref({ days: 7, levels: [], country: null })).toBe('/map');
    expect(mapHref({ days: 3, levels: [], country: 'IRN' })).toBe('/map?days=3&country=IRN');
    expect(mapHref({ days: 7, levels: ['high', 'critical'], country: null })).toBe('/map?level=high,critical');
  });
});

describe('toggleLevel', () => {
  it('adds a level that is not shown, takes off one that is, and goes back to no filter when none or all are left', () => {
    expect(toggleLevel([], 'critical')).toEqual(['critical']);
    expect(toggleLevel(['critical'], 'high')).toEqual(['high', 'critical']);
    expect(toggleLevel(['high', 'critical'], 'critical')).toEqual(['high']);
    expect(toggleLevel(['critical'], 'critical')).toEqual([]);
    expect(toggleLevel(['high', 'medium', 'critical'], 'low')).toEqual([]);
  });
});
