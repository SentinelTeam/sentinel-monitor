// The Countries page's data: grouping a list of leads by country and day, and the route over HTTP.
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from './app';
import { everyone } from './auth/access';
import { CountryLeadsResponse, type CountryLead } from './contract';
import { groupLeads, type CountryLeadsStore } from './country-leads';
import { mockSource } from './mock/source';

const lead = (id: string, importance: number): CountryLead => ({
  id,
  headline: `h ${id}`,
  summary: 's',
  whyItMatters: 'w',
  importance,
  confidence: 'medium',
  coverage: 'new',
  related: [],
  evidence: [
    { id: 1, source: 'r/brasil', url: 'https://www.reddit.com/r/brasil/c/1', excerpt: 'what a commenter wrote' },
  ],
});
const rows = [
  { date: '2026-10-23', country: 'BRA', lead: lead('a', 5) },
  { date: '2026-10-24', country: 'BRA', lead: lead('b', 6) },
  { date: '2026-10-24', country: 'UKR', lead: lead('c', 8) },
  { date: '2026-10-24', country: 'UKR', lead: lead('d', 7) },
];

describe('groupLeads', () => {
  it('groups one day by country, the country with the best lead first and its leads by importance', () => {
    const r = groupLeads(rows, '2026-10-24');
    expect(r.date).toBe('2026-10-24');
    expect(r.dates).toEqual(['2026-10-23', '2026-10-24']);
    expect(r.countries.map((c) => [c.code, c.name, c.leads.map((l) => l.id)])).toEqual([
      ['UKR', 'Ukraine', ['c', 'd']],
      ['BRA', 'Brazil', ['b']],
    ]);
  });
  it('takes the latest day when none is asked for, and an unknown day is empty (not an error)', () => {
    expect(groupLeads(rows).date).toBe('2026-10-24');
    expect(groupLeads(rows, '2026-10-01').countries).toEqual([]);
    expect(groupLeads([]).dates).toEqual([]);
  });
});

describe('GET /country-leads', () => {
  let server: ReturnType<ReturnType<typeof createApp>['listen']>;
  let base = '';
  const store: CountryLeadsStore = { day: async (date) => groupLeads(rows, date) };
  beforeAll(async () => {
    server = createApp(mockSource, { authenticate: everyone, countryLeads: store }).listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise((resolve) => server.close(resolve)));

  it('answers in the contract shape, for a day and for the latest', async () => {
    const day = CountryLeadsResponse.parse(await (await fetch(`${base}/country-leads?date=2026-10-23`)).json());
    expect(day.countries.map((c) => c.code)).toEqual(['BRA']);
    const latest = CountryLeadsResponse.parse(await (await fetch(`${base}/country-leads`)).json());
    expect(latest.date).toBe('2026-10-24');
  });
  it('refuses a date that is not a day', async () => {
    expect((await fetch(`${base}/country-leads?date=yesterday`)).status).toBe(400);
  });
});
