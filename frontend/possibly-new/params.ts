// What the address of the Possibly new page says: the period, a kind and a part of a source. The address holds all of it, so a view can be shared
// and the back button works. What is the default is left out of it.
import { KIND_OPTIONS } from '../browse/browse';

export const PERIODS = [1, 3, 7, 30] as const;
export const DEFAULT_DAYS = 7;

export interface View {
  days: number;
  kind: string; // one of the kinds of KIND_OPTIONS; '' is all of them
  source: string; // part of a feed, subreddit, account or board; '' is any
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export function parseView(sp: Record<string, string | string[] | undefined>): View {
  const days = Number(one(sp.days));
  const kind = one(sp.kind) ?? '';
  return {
    days: (PERIODS as readonly number[]).includes(days) ? days : DEFAULT_DAYS,
    kind: KIND_OPTIONS.some((k) => k.value === kind) ? kind : '',
    source: (one(sp.source) ?? '').trim().slice(0, 100),
  };
}

export function viewHref(v: View): string {
  const q = new URLSearchParams();
  if (v.days !== DEFAULT_DAYS) q.set('days', String(v.days));
  if (v.kind) q.set('kind', v.kind);
  if (v.source) q.set('source', v.source);
  const s = q.toString();
  return s ? `/possibly-new?${s}` : '/possibly-new';
}

// How alike the closest earlier item is, as the page says it: "41% alike".
export const alike = (similarity: number): string => `${Math.round(Math.min(1, Math.max(0, similarity)) * 100)}% alike`;
