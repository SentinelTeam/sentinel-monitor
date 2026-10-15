// The Twitter section of Settings: the accounts we follow and the lists they are in. Pure functions over an array of accounts, so
// the page and its tests share them. Today the page runs on sample data (mock.ts); the same functions will be what the API runs.

export type AccountStatus = 'active' | 'paused' | 'not_found';

export interface Account {
  username: string; // without @, as Twitter spells it
  lists: string[]; // sorted
  tier: 0 | 1 | 2; // 0 = checked every few minutes, 2 = at most once a day
  status: AccountStatus;
  lastPolledAt: string | null;
  lastError: string | null;
}

// The tier of an account comes from its lists, the highest one wins. Same rule as collect/twitter/seed.ts (docs/designs/twitter-collector.html,
// figure 2). TODO: seed.ts keeps its own copy of these sets; make it import this one when the API is built.
const TIER_0 = new Set(['signal', 'whitehouse', 'osint']);
const TIER_1 = new Set([
  'russia-ukraine-nato', 'biorisk', 'econ', 'venezuela', 'climate', 'mainstream-us-media',
  'us-politics-commentators', 'agriculture', 'solar-storms', 'cyber', 'baltic-sea',
  'natural-disasters', 'general-tech', 'forecasting', 'ai-industry-and-safety', 'freight',
  'ai', 'ai-og', 'ai-autonomous-agents-mvp',
]);

export function tierOf(lists: string[]): 0 | 1 | 2 {
  return lists.some((l) => TIER_0.has(l)) ? 0 : lists.some((l) => TIER_1.has(l)) ? 1 : 2;
}

export const TIER_LABEL = { 0: 'minutes', 1: 'hours', 2: 'daily' } as const; // how often it is checked, roughly

// ── reading what a person typed ──────────────────────────────────────────────

const USERNAME = /^[A-Za-z0-9_]{1,15}$/;

// Usernames pasted one per line, or separated by commas or spaces. "@name", "x.com/name" and "twitter.com/name" are accepted.
// Repeats (in any capitalisation) are dropped. `invalid` keeps what could not be read, as typed.
export function parseUsernames(text: string): { valid: string[]; invalid: string[] } {
  const valid: string[] = [];
  const invalid: string[] = [];
  const seen = new Set<string>();
  for (const raw of text.split(/[\s,;]+/)) {
    if (!raw) continue;
    const name = raw.replace(/^(https?:\/\/)?(www\.)?(x|twitter)\.com\//i, '').replace(/[/?#].*$/, '').replace(/^@/, '');
    if (!USERNAME.test(name)) invalid.push(raw);
    else if (!seen.has(name.toLowerCase())) {
      seen.add(name.toLowerCase());
      valid.push(name);
    }
  }
  return { valid, invalid };
}

// "AI Safety" → "ai-safety". Underscores stay: the old tool's lists have them (ca_users). Null when nothing usable is left.
export function listNameOf(text: string): string | null {
  const name = text.trim().toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9_-]/g, '').replace(/^[-_]+|[-_]+$/g, '');
  return name || null;
}

// ── changes ──────────────────────────────────────────────────────────────────

const key = (u: string) => u.toLowerCase();
const withLists = (a: Account, lists: string[]): Account => {
  const sorted = [...new Set(lists)].sort();
  return { ...a, lists: sorted, tier: tierOf(sorted) };
};
const byName = (a: Account, b: Account) => a.username.toLowerCase().localeCompare(b.username.toLowerCase());

function newAccount(username: string, lists: string[]): Account {
  return withLists({ username, lists: [], tier: 2, status: 'active', lastPolledAt: null, lastError: null }, lists);
}

export interface AddResult {
  accounts: Account[];
  added: string[]; // new accounts
  existing: string[]; // already followed: they only gain the list, if one was given
}

// Follow these usernames, optionally putting all of them in a list. An account we already follow is never duplicated.
export function addAccounts(accounts: Account[], usernames: string[], list?: string | null): AddResult {
  const index = new Map(accounts.map((a) => [key(a.username), a]));
  const added: string[] = [];
  const existing: string[] = [];
  for (const username of usernames) {
    const found = index.get(key(username));
    if (found) {
      existing.push(found.username);
      if (list) index.set(key(username), withLists(found, [...found.lists, list]));
    } else {
      added.push(username);
      index.set(key(username), newAccount(username, list ? [list] : []));
    }
  }
  return { accounts: [...index.values()].sort(byName), added, existing };
}

export interface ReplaceResult {
  accounts: Account[];
  added: string[]; // not followed before, created
  joined: string[]; // followed, now in the list
  left: string[]; // were in the list, no longer
}

// Make `name` hold exactly these usernames. Accounts that drop out lose the name; unknown usernames are followed.
export function replaceList(accounts: Account[], name: string, usernames: string[]): ReplaceResult {
  const members = new Set(usernames.map(key));
  const known = new Set(accounts.map((a) => key(a.username)));
  const joined: string[] = [];
  const left: string[] = [];
  const next = accounts.map((a) => {
    const inList = a.lists.includes(name);
    if (members.has(key(a.username)) && !inList) {
      joined.push(a.username);
      return withLists(a, [...a.lists, name]);
    }
    if (!members.has(key(a.username)) && inList) {
      left.push(a.username);
      return withLists(a, a.lists.filter((l) => l !== name));
    }
    return a;
  });
  const added = usernames.filter((u) => !known.has(key(u)));
  return { accounts: [...next, ...added.map((u) => newAccount(u, [name]))].sort(byName), added, joined, left };
}

// The accounts stay and lose the label.
export function deleteList(accounts: Account[], name: string): Account[] {
  return accounts.map((a) => (a.lists.includes(name) ? withLists(a, a.lists.filter((l) => l !== name)) : a));
}

export function removeAccount(accounts: Account[], username: string): Account[] {
  return accounts.filter((a) => key(a.username) !== key(username));
}

// Pause stops the polling and keeps the tweets; resume brings it back (also for an account marked not_found, to try it again).
export function setStatus(accounts: Account[], username: string, status: AccountStatus): Account[] {
  return accounts.map((a) => (key(a.username) === key(username) ? { ...a, status, lastError: status === 'active' ? null : a.lastError } : a));
}

// ── reading the accounts ─────────────────────────────────────────────────────

export interface ListSummary {
  name: string;
  count: number;
  tier: 0 | 1 | 2; // what its accounts are checked at, from the list's name alone
  members: string[];
}

export function listsOf(accounts: Account[]): ListSummary[] {
  const map = new Map<string, string[]>();
  for (const a of accounts) for (const l of a.lists) map.set(l, [...(map.get(l) ?? []), a.username]);
  return [...map.entries()]
    .map(([name, members]) => ({ name, count: members.length, tier: tierOf([name]), members: members.sort((x, y) => key(x).localeCompare(key(y))) }))
    .sort((a, b) => a.tier - b.tier || b.count - a.count || a.name.localeCompare(b.name));
}

export interface Filter {
  text: string; // part of a username
  list: string; // '' = all, NO_LIST = in no list
  status: AccountStatus | '';
}
export const NO_LIST = '(no list)';

export function filterAccounts(accounts: Account[], f: Filter): Account[] {
  const text = f.text.trim().replace(/^@/, '').toLowerCase();
  return accounts.filter(
    (a) =>
      (!text || a.username.toLowerCase().includes(text)) &&
      (!f.list || (f.list === NO_LIST ? a.lists.length === 0 : a.lists.includes(f.list))) &&
      (!f.status || a.status === f.status),
  );
}
