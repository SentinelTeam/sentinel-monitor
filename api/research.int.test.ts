// The research store on a real database: a run is made, listed, read, cancelled, and no more than RESEARCH.maxActive wait or work at once.
import { beforeEach, describe, expect, it } from 'vitest';
import { RESEARCH } from '../analyze/config';
import { client as sql } from '../store/db';
import { resetData } from '../test/db';
import { dbResearch } from './research';

beforeEach(resetData);

describe('dbResearch', () => {
  it('makes a queued run, lists it and reads it with an empty trace and no report', async () => {
    const made = await dbResearch.create('What is known about METR?', 7, 0.25);
    expect(made).toEqual({ id: 1 });
    const [s] = await dbResearch.list(10);
    expect(s).toMatchObject({
      id: 1,
      question: 'What is known about METR?',
      days: 7,
      capUsd: 0.25,
      status: 'queued',
      partial: false,
      costUsd: 0,
    });
    expect(await dbResearch.get(1)).toMatchObject({ steps: [], report: null });
    expect(await dbResearch.get(99)).toBeNull();
  });

  it('refuses a run when RESEARCH.maxActive are already queued or working, and takes one again when one is done', async () => {
    for (let i = 0; i < RESEARCH.maxActive; i++)
      expect(await dbResearch.create('A question about something', 7, 0.1)).not.toBeNull();
    expect(await dbResearch.create('One more question', 7, 0.1)).toBeNull();
    await sql`UPDATE research_runs SET status = 'done' WHERE id = 1`;
    expect(await dbResearch.create('One more question', 7, 0.1)).not.toBeNull();
  });

  it('cancels a queued or working run, and says finished or unknown otherwise', async () => {
    await dbResearch.create('A question about something', 7, 0.1);
    expect(await dbResearch.cancel(1)).toBe('cancelled');
    expect(await dbResearch.cancel(1)).toBe('finished');
    expect(await dbResearch.cancel(99)).toBe('unknown');
    expect(await dbResearch.get(1)).toMatchObject({ status: 'cancelled' });
  });
});
