import { beforeEach, describe, expect, it } from 'vitest';
import { client as sql } from '../../store/db';
import { resetData } from '../../test/db';
import { resolveLinks, type Fetcher } from '../lib/links';

const calls: string[] = [];
const get: Fetcher = async (url) => {
  calls.push(url);
  if (url === 'https://reut.rs/a') return { status: 301, location: 'https://www.reuters.com/a' };
  if (url === 'https://dead.test/x') return { status: 404, location: null };
  return { status: 200, location: null };
};

describe('resolveLinks', () => {
  beforeEach(async () => {
    await resetData();
    calls.length = 0;
  });

  it('follows each address once, and remembers the answer, also when it is "could not follow"', async () => {
    const urls = ['https://reut.rs/a', 'https://dead.test/x', 'https://reut.rs/a'];
    const first = await resolveLinks(urls, get);
    expect(Object.fromEntries(first)).toEqual({
      'https://reut.rs/a': 'https://www.reuters.com/a',
      'https://dead.test/x': null,
    });
    expect(calls.sort()).toEqual(['https://dead.test/x', 'https://reut.rs/a', 'https://www.reuters.com/a']);

    calls.length = 0;
    expect(Object.fromEntries(await resolveLinks(urls, get))).toEqual(Object.fromEntries(first));
    expect(calls).toEqual([]); // both are in the table
  });

  it('tries a failed address again after a day, but not before', async () => {
    await resolveLinks(['https://dead.test/x'], get);
    calls.length = 0;
    await resolveLinks(['https://dead.test/x'], get);
    expect(calls).toEqual([]);
    await sql`UPDATE resolved_links SET resolved_at = now() - interval '25 hours'`;
    await resolveLinks(['https://dead.test/x'], get);
    expect(calls).toEqual(['https://dead.test/x']);
  });

  it('never tries a good answer again', async () => {
    await resolveLinks(['https://reut.rs/a'], get);
    await sql`UPDATE resolved_links SET resolved_at = now() - interval '400 days'`;
    calls.length = 0;
    await resolveLinks(['https://reut.rs/a'], get);
    expect(calls).toEqual([]);
  });

  it('answers nothing for nothing', async () => {
    expect((await resolveLinks([], get)).size).toBe(0);
  });
});
