// The names a digest gives for the scopes of its items.
import { describe, expect, it } from 'vitest';
import { scopeLabels } from '../store';

describe('scopeLabels', () => {
  it('names each scope once: a country by its name, a topic by its label', () => {
    expect(
      scopeLabels([{ scopes: ['country:IRN', 'military'] }, { scopes: ['ai', 'country:IRN'] }, { scopes: [] }]),
    ).toEqual({
      'country:IRN': 'Iran',
      military: 'Military',
      ai: 'AI',
    });
  });
});
