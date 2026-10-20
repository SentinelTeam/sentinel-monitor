// What the address of the map page says: the period, what the shade means, and the country picked. The address holds all of it, so a view
// can be shared and the back button works.
import type { MapCountry } from '../../api/contract';

export const PERIODS = [1, 3, 7, 30] as const;
export const DEFAULT_DAYS = 7;
export type Measure = 'items' | 'serious';
export const MEASURES: { key: Measure; label: string }[] = [{ key: 'items', label: 'How many' }, { key: 'serious', label: 'How serious' }];

export const valueOf = (c: MapCountry, measure: Measure): number => (measure === 'serious' ? c.important : c.items);

export interface View {
  days: number;
  measure: Measure;
  country: string | null;
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export function parseView(sp: Record<string, string | string[] | undefined>): View {
  const days = Number(one(sp.days));
  const country = one(sp.country);
  return {
    days: (PERIODS as readonly number[]).includes(days) ? days : DEFAULT_DAYS,
    measure: one(sp.by) === 'serious' ? 'serious' : 'items',
    country: country && /^[A-Z]{3}$/.test(country) ? country : null,
  };
}

// The address of a view; what is the default is left out.
export function mapHref(v: View): string {
  const q = new URLSearchParams();
  if (v.days !== DEFAULT_DAYS) q.set('days', String(v.days));
  if (v.measure !== 'items') q.set('by', v.measure);
  if (v.country) q.set('country', v.country);
  const s = q.toString();
  return s ? `/map?${s}` : '/map';
}
