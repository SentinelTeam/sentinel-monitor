import { describe, expect, it } from 'vitest';
import { authorize, requiredRole } from '../../api/auth/access';
import { ROLES as API_ROLES } from '../../api/auth/roles';
import { atLeast, canOpen, ROLES, SECTION_NEEDS, type Section } from './roles';

describe('roles', () => {
  it("are the same three as the API's, in the same order", () => {
    expect([...ROLES]).toEqual([...API_ROLES]);
  });

  it('atLeast says whether a role is enough', () => {
    expect(atLeast('admin', 'analyst')).toBe(true);
    expect(atLeast('reader', 'analyst')).toBe(false);
    expect(atLeast('analyst', 'analyst')).toBe(true);
  });

  it('canOpen: a reader the Digest, the Map and Possibly new, an analyst also Countries and Research, an admin also Settings', () => {
    const open = (role: (typeof ROLES)[number]) =>
      (Object.keys(SECTION_NEEDS) as Section[]).filter((s) => canOpen(role, s));
    expect(open('reader')).toEqual(['digest', 'map', 'possibly-new']);
    expect(open('analyst')).toEqual(['digest', 'map', 'possibly-new', 'countries', 'research']);
    expect(open('admin')).toEqual(['digest', 'map', 'possibly-new', 'countries', 'research', 'settings']);
  });
});

// The page of each section reads something from the API; the API says who may. The two tables must agree.
describe('agrees with the API about each page', () => {
  const READS: Record<Section, string> = {
    digest: '/digests',
    map: '/map',
    'possibly-new': '/possibly-new',
    countries: '/country-leads',
    research: '/research',
    settings: '/twitter/accounts',
  };

  it.each(Object.entries(READS) as [Section, string][])('%s (reads %s)', (section, path) => {
    expect(requiredRole('GET', path)).toBe(SECTION_NEEDS[section]);
    for (const role of ROLES) {
      expect(authorize({ email: 'x@y.z', name: 'x', role }, 'GET', path) === 'ok').toBe(canOpen(role, section));
    }
  });

  it('and the tabs of Research read what Research may read: Quick lookup and Browse', () => {
    expect(requiredRole('GET', '/lookups')).toBe(SECTION_NEEDS.research);
    expect(requiredRole('GET', '/items')).toBe(SECTION_NEEDS.research);
  });

  it('and the Users screen is part of Settings', () => {
    expect(requiredRole('GET', '/users')).toBe(SECTION_NEEDS.settings);
  });
});
