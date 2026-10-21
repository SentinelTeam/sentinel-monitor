import { describe, expect, it } from 'vitest';
import { everyLabel, filterAccounts, listNameOf, NO_LIST, type Account } from './twitter';

const acct = (username: string, lists: string[] = [], over: Partial<Account> = {}): Account => ({
  username,
  lists,
  tier: 2,
  status: 'active',
  nextPollAt: '2026-10-15T10:00:00.000Z',
  intervalSeconds: 21_600,
  lastError: null,
  ...over,
});

describe('listNameOf', () => {
  it('makes a list name from what was typed, and keeps the names we have', () => {
    expect(listNameOf(' AI Safety_news ')).toBe('ai-safety_news');
    expect(listNameOf('ca_users')).toBe('ca_users');
    expect(listNameOf('!!!')).toBeNull();
  });
});

describe('everyLabel', () => {
  it.each([
    [300, 'every 5 min'],
    [900, 'every 15 min'],
    [3600, 'every 1 h'],
    [5400, 'every 1.5 h'],
    [21_600, 'every 6 h'],
    [86_400, 'every day'],
    [172_800, 'every 2 days'],
    [10, 'every 1 min'],
  ])('%i s → %s', (seconds, label) => expect(everyLabel(seconds)).toBe(label));
});

describe('filterAccounts', () => {
  const accounts = [
    acct('A', ['signal']),
    acct('B', ['signal', 'econ']),
    acct('C', ['econ']),
    acct('D'),
    acct('Eve', ['econ'], { status: 'paused' }),
  ];
  const f = { text: '', list: '', status: '' as const };

  it('filters by text, list and status together', () => {
    expect(filterAccounts(accounts, { ...f, text: '@e' }).map((a) => a.username)).toEqual(['Eve']);
    expect(filterAccounts(accounts, { ...f, list: 'econ' }).map((a) => a.username)).toEqual(['B', 'C', 'Eve']);
    expect(filterAccounts(accounts, { ...f, list: NO_LIST }).map((a) => a.username)).toEqual(['D']);
    expect(filterAccounts(accounts, { ...f, list: 'econ', status: 'paused' }).map((a) => a.username)).toEqual(['Eve']);
  });
});
