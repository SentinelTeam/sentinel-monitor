// What the address of the 4chan list says: the period and a board. What is the default is left out, as for the other list.
import { DEFAULT_DAYS, PERIODS } from './params';

export interface ChanView {
  days: number;
  board: string; // part of a board name; '' is any
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export function parseChanView(sp: Record<string, string | string[] | undefined>): ChanView {
  const days = Number(one(sp.days));
  return {
    days: (PERIODS as readonly number[]).includes(days) ? days : DEFAULT_DAYS,
    board: (one(sp.board) ?? '').trim().replace(/^\//, '').slice(0, 20),
  };
}

export function chanHref(v: ChanView): string {
  const q = new URLSearchParams();
  if (v.days !== DEFAULT_DAYS) q.set('days', String(v.days));
  if (v.board) q.set('board', v.board);
  const s = q.toString();
  return s ? `/possibly-new/chan?${s}` : '/possibly-new/chan';
}
