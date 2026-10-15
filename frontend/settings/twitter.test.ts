import { describe, expect, it } from 'vitest';
import { addAccounts, deleteList, filterAccounts, listNameOf, listsOf, NO_LIST, parseUsernames, removeAccount, replaceList, setStatus, tierOf, type Account } from './twitter';

const acct = (username: string, lists: string[] = [], over: Partial<Account> = {}): Account => ({
  username, lists, tier: tierOf(lists), status: 'active', lastPolledAt: null, lastError: null, ...over,
});

describe('parseUsernames', () => {
  it('reads one per line, commas and spaces, with @ and profile links', () => {
    expect(parseUsernames('@WhiteHouse\nhttps://x.com/SecDef, twitter.com/VP?lang=en  Mollyploofkins').valid).toEqual(['WhiteHouse', 'SecDef', 'VP', 'Mollyploofkins']);
  });

  it('drops repeats in any capitalisation, keeping the first spelling', () => {
    expect(parseUsernames('Elonmusk\nelonmusk\n@ELONMUSK').valid).toEqual(['Elonmusk']);
  });

  it('keeps what it could not read, as typed', () => {
    const r = parseUsernames('ok_name\nname!\nway_too_long_for_a_twitter_name\nbad-dash');
    expect(r.valid).toEqual(['ok_name']);
    expect(r.invalid).toEqual(['name!', 'way_too_long_for_a_twitter_name', 'bad-dash']);
  });

  it('is empty for blank input', () => {
    expect(parseUsernames('  \n ,; ')).toEqual({ valid: [], invalid: [] });
  });
});

describe('listNameOf', () => {
  it('makes a list name from what was typed', () => {
    expect(listNameOf(' AI Safety_news ')).toBe('ai-safety_news');
    expect(listNameOf('ca_users')).toBe('ca_users'); // a real list of the old tool: its own name must survive
    expect(listNameOf('!!!')).toBeNull();
  });
});

describe('tierOf', () => {
  it('takes the highest tier of the lists', () => {
    expect(tierOf(['econ', 'signal'])).toBe(0);
    expect(tierOf(['econ'])).toBe(1);
    expect(tierOf(['nuno-following'])).toBe(2);
    expect(tierOf([])).toBe(2);
  });
});

describe('addAccounts', () => {
  it('adds new accounts, in a list when one is given, and never duplicates', () => {
    const r = addAccounts([acct('Alice')], ['alice', 'Bob'], 'signal');
    expect(r.added).toEqual(['Bob']);
    expect(r.existing).toEqual(['Alice']);
    expect(r.accounts.map((a) => [a.username, a.lists, a.tier])).toEqual([['Alice', ['signal'], 0], ['Bob', ['signal'], 0]]);
  });

  it('leaves an existing account alone when no list is given', () => {
    const before = [acct('Alice', ['econ'])];
    expect(addAccounts(before, ['ALICE']).accounts).toEqual(before);
  });

  it('starts a new account in tier 2, active, never polled', () => {
    expect(addAccounts([], ['Bob']).accounts).toEqual([acct('Bob')]);
  });
});

describe('replaceList', () => {
  const start = [acct('A', ['signal']), acct('B', ['signal', 'econ']), acct('C', ['econ']), acct('D')];

  it('changes only the accounts that entered or left', () => {
    const r = replaceList(start, 'signal', ['b', 'C', 'New']);
    expect(r.joined).toEqual(['C']);
    expect(r.left).toEqual(['A']);
    expect(r.added).toEqual(['New']);
    expect(r.accounts.find((a) => a.username === 'D')).toBe(start[3]);
    expect(r.accounts.find((a) => a.username === 'B')).toBe(start[1]);
  });

  it('moves the tier with the lists', () => {
    const r = replaceList(start, 'signal', ['C']);
    expect(r.accounts.find((a) => a.username === 'A')!.tier).toBe(2); // was signal only
    expect(r.accounts.find((a) => a.username === 'B')!.tier).toBe(1); // still econ
    expect(r.accounts.find((a) => a.username === 'C')!.tier).toBe(0);
  });

  it('creates a list that did not exist', () => {
    const r = replaceList(start, 'new-list', ['D']);
    expect(r.joined).toEqual(['D']);
    expect(listsOf(r.accounts).find((l) => l.name === 'new-list')!.count).toBe(1);
  });
});

describe('deleteList, removeAccount, setStatus', () => {
  it('delete keeps the accounts and drops the label', () => {
    const r = deleteList([acct('A', ['signal', 'econ']), acct('B')], 'signal');
    expect(r.map((a) => [a.username, a.lists, a.tier])).toEqual([['A', ['econ'], 1], ['B', [], 2]]);
  });

  it('removes an account whatever the capitalisation', () => {
    expect(removeAccount([acct('A'), acct('B')], 'a').map((a) => a.username)).toEqual(['B']);
  });

  it('resuming clears the error', () => {
    const r = setStatus([acct('A', [], { status: 'not_found', lastError: 'no such user' })], 'A', 'active');
    expect(r[0]).toMatchObject({ status: 'active', lastError: null });
  });
});

describe('listsOf and filterAccounts', () => {
  const accounts = [acct('A', ['signal']), acct('B', ['signal', 'econ']), acct('C', ['econ']), acct('D'), acct('Eve', ['econ'], { status: 'paused' })];

  it('summarises the lists, most frequently checked first', () => {
    expect(listsOf(accounts).map((l) => [l.name, l.count])).toEqual([['signal', 2], ['econ', 3]]);
  });

  it('filters by text, list and status together', () => {
    const f = { text: '', list: '', status: '' as const };
    expect(filterAccounts(accounts, { ...f, text: '@e' }).map((a) => a.username)).toEqual(['Eve']);
    expect(filterAccounts(accounts, { ...f, list: 'econ' }).map((a) => a.username)).toEqual(['B', 'C', 'Eve']);
    expect(filterAccounts(accounts, { ...f, list: NO_LIST }).map((a) => a.username)).toEqual(['D']);
    expect(filterAccounts(accounts, { ...f, list: 'econ', status: 'paused' }).map((a) => a.username)).toEqual(['Eve']);
  });
});
