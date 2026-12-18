// The forecast job against a real database, with a scripted model: what is stored, what is kept, duplicates, and when a run is made.
import { beforeEach, describe, expect, it } from 'vitest';
import { client as sql } from '../../store/db';
import { resetData } from '../../test/db';
import { type JobDeps, forecastDue, forecastOnce } from '../forecast/job';
import type { ToolTurn } from '../lib/openrouter';
import { takeLease } from '../lib/queue';

const NOW = new Date('2026-12-18T10:00:00Z');

// A general weekly report ending on `weekEnd` with one top storyline.
async function weekly(weekEnd: string, headline = 'Border clashes widen'): Promise<number> {
  const [run] = await sql<{ id: number }[]>`
    INSERT INTO runs (pipeline, window_start, window_end, status) VALUES ('weekly', now(), now(), 'done') RETURNING id::int`;
  const content = {
    version: 1,
    weekEnd,
    days: [{ date: weekEnd, digestId: 1 }],
    generatedAt: `${weekEnd}T23:00:00.000Z`,
    summary: '',
    top: ['military.1'],
    sections: [
      {
        desk: 'military',
        label: 'Military',
        storylines: [
          {
            id: 'military.1',
            headline,
            text: 'Fighting spread to a second province.',
            severity: 9,
            dates: [weekEnd],
            points: [{ digestId: 1, pointId: 'military.1' }],
          },
        ],
      },
    ],
    counts: { days: 1, points: 1, storylines: 1, sections: 1 },
  };
  const [w] = await sql<{ id: number }[]>`
    INSERT INTO weekly_digests (week_end, run_id, content) VALUES (${weekEnd}::date, ${run!.id}, ${JSON.stringify(content)}::jsonb)
    RETURNING id::int`;
  return w!.id;
}

const refined = (title: string, over: Record<string, unknown> = {}) => ({
  title,
  background: 'Fighting spread to a second province this week; talks are set for January.',
  start: '2026-12-18',
  deadline: '2027-01-20',
  resolution: 'Yes if both governments sign a ceasefire text in the window, according to Reuters or AP.',
  sources: [{ name: 'Reuters', url: null }],
  used: [],
  ...over,
});
const verdict = (over: Record<string, unknown> = {}) => ({
  meaningful: 'great',
  unambiguous: 'good',
  resolvable: 'yes',
  probability: 30,
  reason: 'Clear and open.',
  ...over,
});

// A scripted model (each answer is sent as JSON), vectors by title, and a `same` that says yes.
function setup(answers: unknown[], vectors: Record<string, number> = {}) {
  const queue = [...answers];
  const asked: [string, string][] = [];
  const unit = (i: number) => Array.from({ length: 512 }, (_, k) => (k === i ? 1 : 0));
  const deps: JobDeps = {
    model: 'test-model',
    agents: {
      prompts: { draft: 'D', refine: 'R', verify: 'V', baseline: 'B' },
      makeTools: () => [],
      async turn() {
        if (!queue.length) throw new Error('the test scripted no more turns');
        const content = JSON.stringify(queue.shift());
        const turn: ToolTurn = { content, toolCalls: [], message: { role: 'assistant', content } };
        return turn;
      },
    },
    embed: async (texts) => texts.map((t) => unit(vectors[t.split('\n')[0]!] ?? 0)),
    same: async (a, b) => {
      asked.push([a.split('\n')[0]!, b.split('\n')[0]!]);
      return true;
    },
  };
  return { deps, asked, left: () => queue.length };
}
// One storyline's turns: a draft, its refined question and verdict, and a baseline that writes nothing.
const oneQuestion = (title: string, v = verdict(), over: Record<string, unknown> = {}) => [
  { questions: [{ question: 'Will they sign a ceasefire?', rationale: 'Talks are set.' }] },
  refined(title, over),
  v,
  { questions: [] },
];
const stored = () =>
  sql<{ id: number; title: string; kept: boolean; duplicate_of: number | null; origin: string; has_vector: boolean }[]>`
    SELECT id::int, title, kept, duplicate_of::int, origin, embedding IS NOT NULL AS has_vector FROM forecast_questions ORDER BY id`;
const runs = () =>
  sql`SELECT weekly_digest_id::int, status, backfilled, model, storylines, questions, kept FROM forecast_runs ORDER BY id`;

describe('forecast job', () => {
  beforeEach(resetData);

  it('stores every question, the dropped ones too, and says which are kept', async () => {
    const id = await weekly('2026-12-11');
    expect(await forecastDue()).toBe(true);
    const { deps, left } = setup([
      {
        questions: [
          { question: 'Will the first thing happen?', rationale: 'r' },
          { question: 'Will the second thing happen?', rationale: 'r' },
        ],
      },
      refined('Will they sign a ceasefire between 2026-12-18 and 2027-01-20?'),
      verdict(),
      refined('Will the capital fall between 2026-12-18 and 2027-01-20?'),
      verdict({ probability: 1 }), // near-certain: stored, not kept
      { questions: [refined('Will talks start between 2026-12-18 and 2027-01-20?')] },
      verdict(),
    ]);
    const out = await forecastOnce('w1', { now: NOW, deps });
    expect(left()).toBe(0);
    expect(out).toMatchObject({ status: 'done', weekEnd: '2026-12-11', storylines: 1, questions: 3, kept: 1 });
    expect((await stored()).map((q) => [q.origin, q.kept, q.has_vector])).toEqual([
      ['pipeline', true, true],
      ['pipeline', false, false],
      ['baseline', true, true],
    ]);
    expect(await runs()).toEqual([
      {
        weekly_digest_id: id,
        status: 'done',
        backfilled: false,
        model: 'test-model',
        storylines: 1,
        questions: 3,
        kept: 1,
      },
    ]);
    const [q] =
      await sql`SELECT storyline_id, storyline_headline, window_start::text, deadline::text, verdict, sources, text_hash FROM forecast_questions ORDER BY id LIMIT 1`;
    expect(q).toMatchObject({
      storyline_id: 'military.1',
      storyline_headline: 'Border clashes widen',
      window_start: '2026-12-18',
      deadline: '2027-01-20',
      verdict: { probability: 30 },
      sources: [{ name: 'Reuters', url: null }],
    });
    expect(q!.text_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(await forecastDue()).toBe(false);
  });

  it('writes a weekly’s questions once; --again adds only questions with a new text', async () => {
    await weekly('2026-12-11');
    const title = 'Will they sign a ceasefire between 2026-12-18 and 2027-01-20?';
    expect((await forecastOnce('w1', { now: NOW, deps: setup(oneQuestion(title)).deps })).status).toBe('done');
    expect((await forecastOnce('w1', { now: NOW, deps: setup([]).deps })).status).toBe('nothing');
    const again = await forecastOnce('w1', { now: NOW, again: true, deps: setup(oneQuestion(title)).deps });
    expect(again).toMatchObject({ status: 'done', questions: 0, kept: 0 });
    expect(await stored()).toHaveLength(1);
    expect(await runs()).toHaveLength(2);
  });

  it('marks a question that an open kept one already asks as its duplicate, and does not keep it', async () => {
    await weekly('2026-12-04');
    const first = 'Will they sign a ceasefire between 2026-12-11 and 2027-01-20?';
    await forecastOnce('w1', {
      now: new Date('2026-12-11T10:00:00Z'),
      deps: setup(oneQuestion(first, verdict(), { start: '2026-12-11' })).deps,
    });
    await weekly('2026-12-11');
    const second = 'Will a ceasefire be signed between 2026-12-18 and 2027-01-20?';
    const far = 'Will the border reopen between 2026-12-18 and 2027-01-20?';
    const { deps, asked } = setup(
      [
        {
          questions: [
            { question: 'Will the first thing happen?', rationale: 'r' },
            { question: 'Will the second thing happen?', rationale: 'r' },
          ],
        },
        refined(second),
        verdict(),
        refined(far),
        verdict(),
        { questions: [] },
      ],
      { [second]: 0, [far]: 7 }, // the first question's vector is 0 too: `second` is close to it, `far` is not
    );
    expect(await forecastOnce('w1', { now: NOW, deps })).toMatchObject({ status: 'done', questions: 2, kept: 1 });
    const rows = await stored();
    expect(rows.map((q) => [q.title, q.kept, q.duplicate_of])).toEqual([
      [first, true, null],
      [second, false, rows[0]!.id],
      [far, true, null],
    ]);
    expect(asked).toEqual([[first, second]]); // the model is asked only about a close one
  });

  it('does not compare with a question whose deadline has passed', async () => {
    await weekly('2026-10-09');
    const old = 'Will they sign a ceasefire between 2026-10-16 and 2026-11-20?';
    await forecastOnce('w1', {
      now: new Date('2026-10-16T10:00:00Z'),
      deps: setup(oneQuestion(old, verdict(), { start: '2026-10-16', deadline: '2026-11-20' })).deps,
    });
    await weekly('2026-12-11');
    const { deps, asked } = setup(oneQuestion('Will they sign a ceasefire between 2026-12-18 and 2027-01-20?'));
    await forecastOnce('w1', { now: NOW, deps });
    expect(asked).toEqual([]);
    expect((await stored()).map((q) => q.kept)).toEqual([true, true]);
  });

  it('marks the run of an older weekly as backfilled', async () => {
    const older = await weekly('2026-12-04');
    await weekly('2026-12-11');
    const { deps } = setup(oneQuestion('Will they sign a ceasefire between 2026-12-18 and 2027-01-20?'));
    await forecastOnce('w1', { now: NOW, weekEnd: '2026-12-04', deps });
    expect(await runs()).toMatchObject([{ weekly_digest_id: older, backfilled: true }]);
    expect(await forecastDue()).toBe(true); // the newest weekly still has none
  });

  it('does nothing while another worker holds the lease, or when there is no weekly', async () => {
    expect(await forecastOnce('w1', { now: NOW, deps: setup([]).deps })).toEqual({ status: 'nothing' });
    expect(await forecastDue()).toBe(false);
    await weekly('2026-12-11');
    await takeLease('forecast', 'someone-else', 60);
    expect(await forecastOnce('w1', { now: NOW, deps: setup([]).deps })).toEqual({ status: 'busy' });
    expect(await runs()).toEqual([]);
  });

  it('skips a question that cannot be stored, and still ends the run', async () => {
    await weekly('2026-12-11');
    const { deps } = setup(oneQuestion('Will they sign a ceasefire between 2026-12-18 and 2027-01-20?'));
    deps.embed = async () => {
      throw new Error('embeddings are down');
    };
    // a question that cannot be stored is skipped and the run still ends
    expect(await forecastOnce('w1', { now: NOW, deps })).toMatchObject({ status: 'done', questions: 0 });
    expect(await runs()).toMatchObject([{ status: 'done', questions: 0 }]);
    expect(await forecastDue()).toBe(false);
  });
});
