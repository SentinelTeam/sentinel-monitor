import { describe, expect, it } from 'vitest';
import { STORY_60_ITEMS } from '../../api/mock/story-60';
import { historyDays } from './history';

describe('story history', () => {
  const days = historyDays(STORY_60_ITEMS);

  it('groups items by UTC day, oldest first', () => {
    expect(days.map((d) => d.label)).toEqual(['1 OCT', '2 OCT', '4 OCT']);
  });

  it('collapses comments from one thread on one day into one entry', () => {
    const threads = days.flatMap((d) => d.entries).filter((e) => e.type === 'thread');
    expect(threads.map((t) => t.type === 'thread' && [t.time, t.comments.length])).toEqual([
      ['18:46', 5],
      ['18:58', 8],
    ]);
  });

  it('names a thread whose post was removed without showing "[ Removed by moderator ]"', () => {
    const titles = days.flatMap((d) => d.entries).flatMap((e) => (e.type === 'thread' ? [e.title] : []));
    expect(titles[0]).toMatch(/^Comments on a post that was removed/);
    expect(titles[1]).toMatch(/^More than 400 schools/);
  });

  it('keeps restatements as items, marked, and flags notes that call a claim unverified', () => {
    const lines = days.flatMap((d) => d.entries).flatMap((e) => (e.type === 'thread' ? e.comments : [e]));
    expect(lines.filter((l) => l.restatement)).toHaveLength(4);
    expect(lines.filter((l) => l.unverified).length).toBeGreaterThan(0);
    expect(lines).toHaveLength(21);
  });
});
