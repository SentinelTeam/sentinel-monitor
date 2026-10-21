// The key of a place in an address and in the API: `<kind>:<name key>` ("water:strait of hormuz"), the kind and the comparable name the
// analysis stored (analyze/lib/places.ts nameKey: lowercase, no accents or punctuation). Pure, so the pages use it too.
export const PLACE_KINDS = ['city', 'region', 'water', 'facility', 'other'] as const;
export type PlaceKind = (typeof PLACE_KINDS)[number];

export const PLACE_KEY = /^(city|region|water|facility|other):[\p{L}\p{N}][\p{L}\p{N} ]{0,119}$/u;

export const placeKey = (kind: PlaceKind, nameKey: string): string => `${kind}:${nameKey}`;

export function splitPlaceKey(key: string): { kind: PlaceKind; nameKey: string } | null {
  if (!PLACE_KEY.test(key)) return null;
  const i = key.indexOf(':');
  return { kind: key.slice(0, i) as PlaceKind, nameKey: key.slice(i + 1) };
}
