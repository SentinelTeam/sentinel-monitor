import { describe, expect, it } from 'vitest';
import { PLACE_KINDS as STORED } from '../../../store/schema';
import { PLACE_KEY, PLACE_KINDS, placeKey, splitPlaceKey } from '../place';

describe('the key of a place', () => {
  it('is the kind and the comparable name, and splits back', () => {
    expect(placeKey('water', 'strait of hormuz')).toBe('water:strait of hormuz');
    expect(splitPlaceKey('water:strait of hormuz')).toEqual({ kind: 'water', nameKey: 'strait of hormuz' });
    expect(splitPlaceKey('city:北京')).toEqual({ kind: 'city', nameKey: '北京' });
  });

  it('refuses anything else: another kind, no name, a name with punctuation or too long', () => {
    for (const k of [
      'water',
      'water:',
      'harbour:x',
      'water: x',
      "water:a'b",
      'water:a;b',
      `water:${'x'.repeat(121)}`,
      '',
    ])
      expect(splitPlaceKey(k), k).toBeNull();
    expect(PLACE_KEY.test(`water:${'x'.repeat(120)}`)).toBe(true);
  });

  it('has the same kinds as the database stores (the CHECK of item_places and the analysis)', () => {
    expect([...PLACE_KINDS]).toEqual([...STORED]);
  });
});
