// The roles, as the pages need them: which pages a role may open. The API decides for real (api/auth/access.ts); this only decides what the
// menu shows and sends a person who cannot open a page to a friendly page instead of an error. lib/roles.test.ts fails if it and the API's
// table disagree. (A copy of the few lines of api/auth/roles.ts: the pages' server does not import the API's code.)
export const ROLES = ['reader', 'analyst', 'admin'] as const;
export type Role = (typeof ROLES)[number];

export const atLeast = (role: Role, minimum: Role): boolean => ROLES.indexOf(role) >= ROLES.indexOf(minimum);

export type Section = 'digest' | 'map' | 'possibly-new' | 'countries' | 'research' | 'settings';

// The least role that opens each page of the menu. Settings holds the Users screen as well.
export const SECTION_NEEDS: Record<Section, Role> = {
  digest: 'reader',
  map: 'reader',
  'possibly-new': 'reader',
  countries: 'analyst', // what commenters say, not yet checked
  research: 'analyst', // with its tabs: Research, Quick lookup and Browse
  settings: 'admin',
};

export const canOpen = (role: Role, section: Section): boolean => atLeast(role, SECTION_NEEDS[section]);

// What each role can do, for a person who wonders.
export const ROLE_HELP: Record<Role, string> = {
  reader: 'the Digest, the Weekly, the Map and Possibly new',
  analyst: 'the Digest, the Weekly, the Map and Possibly new, Countries and Research (with Browse)',
  admin: 'everything: also Settings (the Twitter accounts and lists) and Users',
};
