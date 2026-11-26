// What the address of the map page says: the period, the severity levels shown, the country picked, and a place of it. The address holds all of it, so a
// view can be shared and the back button works.
import { LEVELS, type Level } from '../../api/map/level';
import { PLACE_KEY } from '../../api/map/place';

export const PERIODS = [1, 3, 7, 30] as const;
export const DEFAULT_DAYS = 7;

export interface View {
  days: number;
  levels: Level[]; // the levels shown, in the order of LEVELS; none: all of them
  country: string | null;
  place: string | null; // of the country picked: only the items that say something happens there (api/map/place.ts)
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export function parseView(sp: Record<string, string | string[] | undefined>): View {
  const days = Number(one(sp.days));
  const country = one(sp.country);
  const asked = (one(sp.level) ?? '').split(',');
  const levels = LEVELS.filter((l) => asked.includes(l));
  const place = one(sp.place);
  return {
    days: (PERIODS as readonly number[]).includes(days) ? days : DEFAULT_DAYS,
    levels: levels.length === LEVELS.length ? [] : levels,
    country: country && /^[A-Z]{3}$/.test(country) ? country : null,
    place: country && /^[A-Z]{3}$/.test(country) && place && PLACE_KEY.test(place) ? place : null, // a place belongs to the country picked
  };
}

// The levels shown after a click on one: it joins the ones shown, or leaves them. All four, like none, is no filter.
export function toggleLevel(levels: Level[], level: Level): Level[] {
  const next = LEVELS.filter((l) => (l === level ? !levels.includes(l) : levels.includes(l)));
  return next.length === LEVELS.length ? [] : next;
}

// The address of a view; what is the default is left out.
export function mapHref(v: View): string {
  const q = new URLSearchParams();
  if (v.days !== DEFAULT_DAYS) q.set('days', String(v.days));
  if (v.levels.length > 0) q.set('level', v.levels.join(','));
  if (v.country) q.set('country', v.country);
  if (v.country && v.place) q.set('place', v.place);
  const s = q.toString().replace(/%2C/g, ','); // the commas of a list are not worth escaping
  return s ? `/map?${s}` : '/map';
}
