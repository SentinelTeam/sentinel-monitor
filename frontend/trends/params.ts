// What the address of the trends page says: the least importance counted, and whether the charts share one scale. The address holds both,
// so a view can be shared and the back button works.
export const MINIMUMS = [6, 7, 8, 9] as const;
export const DEFAULT_MIN = 8;
export const SCALES = ['own', 'same'] as const;
export type Scale = (typeof SCALES)[number];

export interface View {
  min: number; // items rated this or more are counted
  scale: Scale; // own: each topic's bars fill its own chart; same: every chart has the height of the busiest topic
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export function parseView(sp: Record<string, string | string[] | undefined>): View {
  const min = Number(one(sp.min));
  return {
    min: (MINIMUMS as readonly number[]).includes(min) ? min : DEFAULT_MIN,
    scale: one(sp.scale) === 'same' ? 'same' : 'own',
  };
}

// The address of a view; what is the default is left out.
export function trendsHref(v: View): string {
  const q = new URLSearchParams();
  if (v.min !== DEFAULT_MIN) q.set('min', String(v.min));
  if (v.scale !== 'own') q.set('scale', v.scale);
  const s = q.toString();
  return s ? `/trends?${s}` : '/trends';
}
