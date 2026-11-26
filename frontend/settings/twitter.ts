// The Twitter section of Settings: what the page needs to show and filter the accounts and lists it gets from the API
// (api/twitter/routes.ts). The rules that change them (tiers, intervals, reading usernames) live on the server, in collect/twitter/rules.ts.
import type { TwitterAccount, TwitterList } from '../../api/schemas';

export type Account = TwitterAccount;
export type List = TwitterList;
export type AccountStatus = Account['status'];

export const NO_LIST = '(no list)';

// The same rule as collect/twitter/rules.ts: the page names a list in the address of a request, and the API only accepts a clean name.
// collect/twitter/tests/rules.test.ts fails if the two disagree.
export function listNameOf(text: string): string | null {
  const name = text
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9_-]/g, '')
    .replace(/^[-_]+|[-_]+$/g, '');
  return name || null;
}

// How often an account is checked, as a person says it: "every 15 min", "every 6 h", "every 2 days".
export function everyLabel(seconds: number): string {
  if (seconds < 3600) return `every ${Math.max(1, Math.round(seconds / 60))} min`;
  if (seconds < 86_400) return `every ${Number((seconds / 3600).toFixed(1))} h`;
  const days = Number((seconds / 86_400).toFixed(1));
  return days === 1 ? 'every day' : `every ${days} days`;
}

export interface Filter {
  text: string; // part of a username
  list: string; // '' = all, NO_LIST = in no list
  status: AccountStatus | '';
}

export function filterAccounts(accounts: Account[], f: Filter): Account[] {
  const text = f.text.trim().replace(/^@/, '').toLowerCase();
  return accounts.filter(
    (a) =>
      (!text || a.username.toLowerCase().includes(text)) &&
      (!f.list || (f.list === NO_LIST ? a.lists.length === 0 : a.lists.includes(f.list))) &&
      (!f.status || a.status === f.status),
  );
}
