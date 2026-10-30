// The shadow-mode report (analyze/steps/filter-report.ts) on a real database.
import { beforeEach, describe, expect, it } from 'vitest';
import { client as sql } from '../../store/db';
import { seedRedditThread } from '../../test/analysis';
import { resetData } from '../../test/db';
import { filterReport, formatReport } from '../steps/filter-report';

describe('filterReport', () => {
  beforeEach(resetData);

  it('counts what the filter would drop and what that would lose, against the real verdicts', async () => {
    const rej = await seedRedditThread({
      postState: 'rejected_1',
      comments: [
        { text: 'a', state: 'rejected_1' },
        { text: 'b', state: 'rejected_1' },
        { text: 'c', state: 'reported' },
      ],
    });
    const ok = await seedRedditThread({
      postState: 'ready',
      comments: [
        { text: 'd', state: 'ready' },
        { text: 'e', state: 'pending_2' },
        { text: 'w', state: 'pending_1' },
      ],
      subreddit: 'other',
    });
    const scores = [0.001, 0.5, 0.01, 0.9, 0.002, 0.0001]; // a b c | d e w(not judged: left out)
    const ids = [...rej.commentQueueIds, ...ok.commentQueueIds];
    for (const [i, s] of scores.entries())
      await sql`INSERT INTO filter_scores (item_id, model, score) VALUES (${ids[i]!}, 'sentinel_v2', ${s})`;
    await sql`INSERT INTO filter_scores (item_id, model, score) VALUES (${ids[0]!}, 'sentinel_other', 0.9)`; // another model: not counted

    const r = await filterReport({ model: 'sentinel_v2', days: 7, cut: 0.0171 });
    // scored a b c d e; dropped a (0.001), c (0.01), e (0.002); passes c d e; passes lost c, e; kept c d; kept lost c
    expect(r.total).toEqual({ scored: 5, dropped: 3, passes: 3, passesLost: 2, kept: 2, keptLost: 1 });
    expect(r.byPostVerdict['post rejected']).toMatchObject({ scored: 3, dropped: 2 });
    expect(r.byPostVerdict['post passed']).toMatchObject({ scored: 2, dropped: 1 });
    expect(r.bySubreddit.other).toMatchObject({ scored: 2 });
    const at = r.sweep.find((s) => s.cut === 0.0171)!;
    expect(at.droppedPct).toBeCloseTo(60);
    expect(at.passesKeptPct).toBeCloseTo(33.33, 1);
    expect(at.keptLost).toBe(1);
    expect(formatReport(r)).toContain('cut-off 0.0171');
  });

  it('is empty, not an error, when nothing was scored', async () => {
    const r = await filterReport({ model: 'sentinel_v2', days: 7 });
    expect(r.total.scored).toBe(0);
    expect(r.sweep[0]!.passesKeptPct).toBeNull();
  });
});
