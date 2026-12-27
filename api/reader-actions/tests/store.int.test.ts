// What the readers did, in the database: one row per action, and nothing is ever taken away.
import { beforeEach, describe, expect, it } from 'vitest';
import { client as sql } from '../../../store/db';
import { resetData } from '../../../test/db';
import { dbReaderActions } from '../store';

const point = {
  target: 'day:2026-11-24:military.2',
  headline: 'Border clashes widen',
  desk: 'Military',
  items: [12, 15],
};

describe('dbReaderActions', () => {
  beforeEach(resetData);

  it('adds a row per action, with who did it, from where, and the items behind it', async () => {
    await dbReaderActions.record('ana@x.test', {
      client: 'web',
      actions: [
        { action: 'mark', ...point },
        { action: 'card', target: 'i7', headline: 'One item', desk: '', items: [7] },
      ],
    });
    await dbReaderActions.record('ana@x.test', { client: 'tui', actions: [{ action: 'unmark', ...point }] });
    const rows = await sql`
      SELECT person, action, client, target, headline, desk, item_ids::int[] AS items FROM reader_actions ORDER BY id`;
    expect(rows.map((r) => ({ ...r }))).toEqual([
      { person: 'ana@x.test', action: 'mark', client: 'web', ...point },
      { person: 'ana@x.test', action: 'card', client: 'web', target: 'i7', headline: 'One item', desk: '', items: [7] },
      { person: 'ana@x.test', action: 'unmark', client: 'tui', ...point }, // the mark before it is still there
    ]);
  });
});
