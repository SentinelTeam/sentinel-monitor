// The Countries page's data from the database: the leads the daily job stored, with the report items they add to and the comments behind them.
import { beforeEach, describe, expect, it } from 'vitest';
import { client as sql } from '../../../store/db';
import { SIGNALS } from '../../../analyze/config';
import { seedQueue, seedRedditThread } from '../../../test/analysis';
import { resetData } from '../../../test/db';
import { CountryLeadsResponse } from '../schemas';
import { dbCountryLeads } from '../store';

describe('dbCountryLeads', () => {
  beforeEach(resetData);

  it('is empty, not an error, before any lead is stored', async () => {
    expect(CountryLeadsResponse.parse(await dbCountryLeads.day())).toEqual({ date: '', dates: [], countries: [] });
  });

  it('gives a day grouped by country, with the report items and the comments behind each lead; the latest day by default', async () => {
    const t = await seedRedditThread({
      postState: 'rejected_1',
      subreddit: 'brasil',
      comments: [{ text: 'What a commenter wrote, in full.' }],
    });
    const [kept] = await seedQueue(1, 'ready');
    await sql`UPDATE analyzable_items SET summary = 'The runoff is on Sunday.' WHERE id = ${kept!}`;
    const row = (
      country: string,
      day: string,
      headline: string,
      importance: number,
      comments: number[],
      related: number[],
    ) =>
      sql`INSERT INTO country_leads (country, day, prompt, position, headline, summary, why_it_matters, importance, confidence, coverage, related_item_ids, comment_ids)
          VALUES (${country}, ${day}::date, ${SIGNALS.prompt}, 0, ${headline}, 's', 'w', ${importance}, 'medium', ${related.length ? 'related' : 'new'},
                  ${related}::bigint[], ${comments}::bigint[])`;
    await row('BRA', '2026-10-19', 'Older', 5, [], []);
    await row('BRA', '2026-10-20', 'Brazil lead', 6, [t.commentIds[0]!, 999999], [kept!]);
    await row('UKR', '2026-10-20', 'Ukraine lead', 8, [], []);
    await sql`INSERT INTO country_leads (country, day, prompt, position, headline, summary, why_it_matters, importance, confidence, coverage)
              VALUES ('BRA', '2026-10-20', 'another-prompt.v9', 0, 'Other prompt', 's', 'w', 9, 'low', 'new')`; // not the prompt in use

    const r = CountryLeadsResponse.parse(await dbCountryLeads.day());
    expect(r.date).toBe('2026-10-20');
    expect(r.dates).toEqual(['2026-10-19', '2026-10-20']);
    expect(r.countries.map((c) => [c.code, c.leads.map((l) => l.headline)])).toEqual([
      ['UKR', ['Ukraine lead']],
      ['BRA', ['Brazil lead']],
    ]);
    const lead = r.countries[1]!.leads[0]!;
    expect(lead.related).toEqual([
      { id: kept!, title: expect.stringContaining('Kinmen'), summary: 'The runoff is on Sunday.', url: null },
    ]);
    expect(lead.evidence).toHaveLength(1); // 999999 does not exist
    expect(lead.evidence[0]).toMatchObject({
      id: t.commentIds[0],
      source: 'r/brasil',
      excerpt: 'What a commenter wrote, in full.',
    });
    expect((await dbCountryLeads.day('2026-10-19')).countries).toHaveLength(1);
    expect((await dbCountryLeads.day('2026-10-01')).countries).toEqual([]);
  });
});
