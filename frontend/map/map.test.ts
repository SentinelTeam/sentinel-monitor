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
