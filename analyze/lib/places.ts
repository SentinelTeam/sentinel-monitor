// The places an item names (docs/designs/map-places.md): what the model is asked for, and what is kept of its answer. Pure: no database.
import countries from 'i18n-iso-countries';
import { z } from 'zod';
import { PLACE_KINDS, PLACE_ROLES } from '../../store/schema';
import { PLACES } from '../config';

// Every property required and nothing extra, as the provider's strict JSON schema wants (analyze/lib/openrouter.ts).
export const PlacesAnswer = z.object({
  items: z.array(
    z.object({
      id: z.number(),
      places: z.array(
        z.object({ name: z.string(), kind: z.enum(PLACE_KINDS), country: z.string(), role: z.enum(PLACE_ROLES) }),
      ),
    }),
  ),
});
export type PlacesAnswer = z.infer<typeof PlacesAnswer>;

export interface Place {
  name: string;
  nameKey: string;
  kind: (typeof PLACE_KINDS)[number];
  country: string; // ISO alpha-3, or ''
  role: (typeof PLACE_ROLES)[number];
}

// The name made comparable: lowercase, accents and punctuation gone, spaces squeezed, a leading "the" dropped. "The Strait of Hormuz",
// "Strait of Hormuz" and "STRAIT OF HORMUZ." are one place. (Not an alias table: "Hormuz Strait" is a different key until one is needed.)
export function nameKey(name: string): string {
  return name
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/^the /, '')
    .trim();
}

// What is kept of one item's places: a name that is empty or too long is dropped, a country code the world does not have becomes '' (the
// model is not sure), one place named twice is one (the same key and kind: it keeps the "event"), and a list longer than PLACES.maxPlaces is cut.
export function cleanPlaces(raw: PlacesAnswer['items'][number]['places']): Place[] {
  const byKey = new Map<string, Place>();
  for (const p of raw) {
    const name = p.name.replace(/\s+/g, ' ').trim();
    const key = nameKey(name);
    if (!key || name.length > 120 || key.length > 120) continue;
    const country = /^[A-Z]{3}$/.test(p.country) && countries.alpha3ToAlpha2(p.country) ? p.country : '';
    const id = `${p.kind}:${key}`;
    const had = byKey.get(id);
    if (!had) byKey.set(id, { name, nameKey: key, kind: p.kind, country, role: p.role });
    else if (had.role === 'mention' && p.role === 'event')
      byKey.set(id, { ...had, role: 'event', country: had.country || country });
    else if (!had.country && country) had.country = country;
  }
  return [...byKey.values()].slice(0, PLACES.maxPlaces);
}

// What the model is shown for a batch: one block per item, by its id in the queue.
export function placesPrompt(items: { id: number; kind: string; title: string | null; summary: string }[]): string {
  return items
    .map(
      (i) => `id ${i.id} (${i.kind}): ${[i.title, i.summary].filter(Boolean).join(' — ').slice(0, PLACES.itemChars)}`,
    )
    .join('\n\n');
}
