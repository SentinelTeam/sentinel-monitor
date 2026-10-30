// What the address of the Countries page says: the day. Nothing in it means the latest day that has leads.
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export interface View {
  date?: string; // YYYY-MM-DD
}

export function parseView(sp: Record<string, string | string[] | undefined>): View {
  const date = one(sp.date) ?? '';
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? { date } : {};
}

export const viewHref = (v: View): string => (v.date ? `/countries?date=${v.date}` : '/countries');

// How many of the latest days that have leads the page offers to click on.
export const DAYS_SHOWN = 14;
