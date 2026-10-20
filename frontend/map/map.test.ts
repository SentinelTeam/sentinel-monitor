import { describe, expect, it } from 'vitest';
import { shade, worldShapes } from './geo';
import { mapHref, parseView } from './params';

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

describe('shade', () => {
  it('is 0 for nothing, 5 for the highest, and never 0 for something', () => {
    expect(shade(0, 10)).toBe(0);
    expect(shade(10, 10)).toBe(5);
    expect(shade(1, 1000)).toBe(1);
    expect(shade(5, 0)).toBe(0);
  });

  it('lifts the small ones: a quarter of the highest is already the middle of the scale', () => {
    expect(shade(25, 100)).toBe(3);
  });
});

describe('the address of the map', () => {
  it('reads the period, the measure and the country, and falls back to the defaults for anything else', () => {
    expect(parseView({})).toEqual({ days: 7, measure: 'items', country: null });
    expect(parseView({ days: '30', by: 'serious', country: 'IRN' })).toEqual({ days: 30, measure: 'serious', country: 'IRN' });
    expect(parseView({ days: '5', by: 'x', country: 'iran' })).toEqual({ days: 7, measure: 'items', country: null });
    expect(parseView({ days: ['3', '7'] }).days).toBe(3);
  });

  it('writes only what is not the default, so the plain page keeps its plain address', () => {
    expect(mapHref({ days: 7, measure: 'items', country: null })).toBe('/map');
    expect(mapHref({ days: 3, measure: 'serious', country: 'IRN' })).toBe('/map?days=3&by=serious&country=IRN');
  });
});
