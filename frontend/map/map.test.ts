import { describe, expect, it } from 'vitest';
import { worldShapes } from './geo';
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

describe('the address of the map', () => {
  it('reads the period and the country, and falls back to the defaults for anything else (an old ?by= is ignored)', () => {
    expect(parseView({})).toEqual({ days: 7, country: null });
    expect(parseView({ days: '30', country: 'IRN' })).toEqual({ days: 30, country: 'IRN' });
    expect(parseView({ days: '5', by: 'serious', country: 'iran' })).toEqual({ days: 7, country: null });
    expect(parseView({ days: ['3', '7'] }).days).toBe(3);
  });

  it('writes only what is not the default, so the plain page keeps its plain address', () => {
    expect(mapHref({ days: 7, country: null })).toBe('/map');
    expect(mapHref({ days: 3, country: 'IRN' })).toBe('/map?days=3&country=IRN');
  });
});
