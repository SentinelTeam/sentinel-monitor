// Readable names for tags (scopes): "country:IRN" → "Iran", "ai" → "AI", "biosecurity" → "Biosecurity".
// Same rule as deskLabel() in frontend/digest/schema.ts; that copy goes away with the old digest page.
import countries from 'i18n-iso-countries';
import type { Tag } from './contract';

const regionNames = new Intl.DisplayNames(['en'], { type: 'region' });
const TOPIC_LABELS: Record<string, string> = { ai: 'AI', disinfo: 'Disinformation' };

export function tagLabel(id: string): string {
  if (id.startsWith('country:')) {
    const alpha2 = countries.alpha3ToAlpha2(id.slice(8));
    return (alpha2 && regionNames.of(alpha2)) || id.slice(8);
  }
  return TOPIC_LABELS[id] ?? id.charAt(0).toUpperCase() + id.slice(1);
}

export const tag = (id: string): Tag => ({ id, label: tagLabel(id) });
