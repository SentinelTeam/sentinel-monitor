// The shapes of GET /map and GET /map/:code.
import { z } from 'zod';
import { ItemKind, Time } from '../lib/schemas';

export const MapCountry = z.strictObject({
  code: z.string(), // ISO 3166 alpha-3, as the analysis tags it: "IRN"
  numeric: z.string().nullable(), // the ISO number the map's outlines are drawn with ("364"); null for a code with no outline
  name: z.string(),
  items: z.number().int(), // items that passed stage 2 in the period
  level: z.enum(['low', 'medium', 'high', 'critical']), // how severe, by the rules of api/map/level.ts
  maxImportance: z.number().int(), // the highest importance among its items, 1–10
  sources: z.number().int(), // independent sources that rated an item 9 or 10 in the recent days
  headline: z.string().nullable(), // its most important item: the title, or the start of the summary
});
export const MapResponse = z.strictObject({
  days: z.number().int(),
  criticalSources: z.number().int(), // the rule of Critical: this many independent sources rating 9–10 ...
  criticalDays: z.number().int(), // ... in these last days
  countries: z.array(MapCountry),
});
export type MapCountry = z.infer<typeof MapCountry>;
export type MapResponse = z.infer<typeof MapResponse>;

export const MapCountryItem = z.strictObject({
  id: z.number().int(), // the analysis queue's id of the item
  kind: ItemKind,
  source: z.string(),
  title: z.string().nullable(),
  summary: z.string(),
  importance: z.number().int(),
  publishedAt: Time,
  url: z.string().nullable(),
  discussionUrl: z.string().nullable(),
});
// A place the items of a country name below country level (docs/designs/map-places.md), counted over the items the panel lists.
export const MapPlace = z.strictObject({
  key: z.string(), // `<kind>:<name key>`, api/map/place.ts: what ?place= takes
  name: z.string(), // as most often written
  kind: z.enum(['city', 'region', 'water', 'facility', 'other']),
  country: z.string(), // ISO alpha-3 of the country the place is in, as most often said; empty when none or unsure: it may not be the country picked
  items: z.number().int(), // items of the country (in the period) that say what happens there
  maxImportance: z.number().int(),
});
export const MapCountryResponse = z.strictObject({
  days: z.number().int(),
  country: z.string(),
  name: z.string(),
  place: z.string().nullable(), // the key the items are filtered by, if any
  places: z.array(MapPlace), // the most named, by items
  items: z.array(MapCountryItem),
});
export type MapPlace = z.infer<typeof MapPlace>;
export type MapCountryItem = z.infer<typeof MapCountryItem>;
export type MapCountryResponse = z.infer<typeof MapCountryResponse>;
