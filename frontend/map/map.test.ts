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
  it('reads the period, the levels, the country and its place, and falls back to the defaults for anything else (an old ?by= is ignored)', () => {
    expect(parseView({})).toEqual({ days: 7, levels: [], country: null, place: null });
    expect(parseView({ days: '30', level: 'high,critical', country: 'IRN', place: 'water:strait of hormuz' })).toEqual({
      days: 30,
      levels: ['high', 'critical'],
      country: 'IRN',
      place: 'water:strait of hormuz',
    });
    expect(parseView({ days: '5', by: 'serious', country: 'iran' })).toEqual({
      days: 7,
      levels: [],
      country: null,
      place: null,
    });
    expect(parseView({ days: ['3', '7'] }).days).toBe(3);
  });

  it('keeps the levels in their order, drops what is not a level, and takes all four as no filter', () => {
    expect(parseView({ level: 'critical,low,nonsense' }).levels).toEqual(['low', 'critical']);
    expect(parseView({ level: 'critical,high,medium,low' }).levels).toEqual([]);
    expect(parseView({ level: 'nonsense' }).levels).toEqual([]);
  });

  it('takes a place only of a country picked, and only if it is a place key', () => {
    expect(parseView({ place: 'water:strait of hormuz' }).place).toBeNull(); // no country
    expect(parseView({ country: 'IRN', place: 'harbour:x' }).place).toBeNull();
    expect(parseView({ country: 'IRN', place: "water:x'; drop" }).place).toBeNull();
    expect(parseView({ country: 'IRN', place: ['city:tehran', 'city:x'] }).place).toBe('city:tehran');
  });

  it('writes only what is not the default, so the plain page keeps its plain address', () => {
    expect(mapHref({ days: 7, levels: [], country: null, place: null })).toBe('/map');
    expect(mapHref({ days: 3, levels: [], country: 'IRN', place: null })).toBe('/map?days=3&country=IRN');
    expect(mapHref({ days: 7, levels: ['high', 'critical'], country: null, place: null })).toBe(
      '/map?level=high,critical',
    );
    expect(mapHref({ days: 7, levels: [], country: 'IRN', place: 'water:strait of hormuz' })).toBe(
      '/map?country=IRN&place=water%3Astrait+of+hormuz',
    );
    expect(mapHref({ days: 7, levels: [], country: null, place: 'water:strait of hormuz' })).toBe('/map'); // a place of no country is not written
  });

  it('round-trips a place through its address', () => {
    const href = mapHref({ days: 3, levels: ['critical'], country: 'IRN', place: 'city:bandar abbas' });
    const sp = Object.fromEntries(new URL(href, 'http://x').searchParams);
    expect(parseView(sp)).toEqual({ days: 3, levels: ['critical'], country: 'IRN', place: 'city:bandar abbas' });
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
