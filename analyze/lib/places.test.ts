import { describe, expect, it } from 'vitest';
import { cleanPlaces, nameKey, placesPrompt } from './places';

const raw = (
  name: string,
  over: Partial<{
    kind: 'city' | 'region' | 'water' | 'facility' | 'other';
    country: string;
    role: 'event' | 'mention';
  }> = {},
) => ({ name, kind: 'city' as const, country: 'UKR', role: 'event' as const, ...over });

describe('nameKey', () => {
  it('makes names comparable: case, accents, punctuation, spaces, a leading "the"', () => {
    expect(nameKey('The Strait of Hormuz')).toBe('strait of hormuz');
    expect(nameKey('  STRAIT of  Hormuz. ')).toBe('strait of hormuz');
    expect(nameKey('Zürich')).toBe('zurich');
    expect(nameKey("Cox's Bazar")).toBe('cox s bazar');
    expect(nameKey('Washington, D.C.')).toBe('washington d c');
  });

  it('keeps letters of every script and digits, and gives nothing for a name of no letters', () => {
    expect(nameKey('北京')).toBe('北京');
    expect(nameKey('القاهرة')).toBe('القاهرة');
    expect(nameKey('Area 51')).toBe('area 51');
    expect(nameKey('—')).toBe('');
  });
});

describe('cleanPlaces', () => {
  it('keeps the name as written, with its key, kind, country and role', () => {
    expect(cleanPlaces([raw('Kyiv')])).toEqual([
      { name: 'Kyiv', nameKey: 'kyiv', kind: 'city', country: 'UKR', role: 'event' },
    ]);
  });

  it('makes one place of the same key and kind, and keeps the event, and a country when only one of them had it', () => {
    const out = cleanPlaces([
      raw('The Strait of Hormuz', { kind: 'water', country: '', role: 'mention' }),
      raw('Strait of Hormuz', { kind: 'water', country: 'IRN', role: 'event' }),
    ]);
    expect(out).toEqual([
      { name: 'The Strait of Hormuz', nameKey: 'strait of hormuz', kind: 'water', country: 'IRN', role: 'event' },
    ]);
  });

  it('keeps two places of one name and different kinds apart (a city and the region named after it)', () => {
    expect(cleanPlaces([raw('Gaza', { kind: 'city' }), raw('Gaza', { kind: 'region' })]).map((p) => p.kind)).toEqual([
      'city',
      'region',
    ]);
  });

  it('blanks a country code the world does not have, and one that is not three capital letters', () => {
    expect(
      cleanPlaces([
        raw('A', { country: 'XXX' }),
        raw('B', { country: 'ukr' }),
        raw('C', { country: 'UK' }),
        raw('D', { country: '' }),
      ]).map((p) => p.country),
    ).toEqual(['', '', '', '']);
    expect(cleanPlaces([raw('E', { country: 'IRN' })])[0]!.country).toBe('IRN');
  });

  it('drops a name with no letters or an absurd length', () => {
    expect(cleanPlaces([raw('—'), raw('x'.repeat(121)), raw('Fine')]).map((p) => p.name)).toEqual(['Fine']);
  });

  it('cuts a list at the most an item can have', () => {
    const many = Array.from({ length: 30 }, (_, i) => raw(`Town ${i}`));
    expect(cleanPlaces(many)).toHaveLength(12);
  });
});

describe('placesPrompt', () => {
  it('shows each item by its id, with title and summary joined, and cut at the configured length', () => {
    const text = placesPrompt([
      { id: 7, kind: 'news_article', title: 'A title', summary: 'A summary.' },
      { id: 8, kind: 'tweet', title: null, summary: 'y'.repeat(2000) },
    ]);
    expect(text).toContain('id 7 (news_article): A title — A summary.');
    expect(text).toContain('id 8 (tweet): yyy');
    expect(text.split('\n\n')[1]!.length).toBeLessThan(950);
  });
});
