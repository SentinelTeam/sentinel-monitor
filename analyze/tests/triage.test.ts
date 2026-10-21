import { describe, expect, it } from 'vitest';
import { PROMPTS } from '../config';
import type { Item } from '../items';
import { batchGroups, groupItems, isReply, render, triagePromptName, triageSystem } from '../lib/triage';

const base = {
  author: null,
  lang: null,
  publishedAt: new Date('2026-10-14T10:00:00Z'),
  collectedAt: new Date('2026-10-14T10:01:00Z'),
};
const opening = (id: number, over: Partial<Item> = {}): Item => ({
  ...base,
  key: `x${id}`,
  kind: 'chan_post',
  id,
  source: '4chan/g',
  title: 'Anthropic weights thread',
  text: 'Somebody posted a torrent of a lab model.',
  isOp: true,
  ...over,
});
const reply = (id: number, op: number | null, over: Partial<Item> = {}): Item => ({
  ...base,
  key: `x${id}`,
  kind: 'chan_post',
  id,
  source: '4chan/g',
  title: null,
  text: 'It is real, the hash matches the one from the lab.',
  isOp: false,
  postKey: op ? `x${op}` : undefined,
  postTitle: 'Anthropic weights thread · Somebody posted a torrent of a lab model.',
  ...over,
});
const comment = (id: number, post: number): Item => ({
  ...base,
  key: `c${id}`,
  kind: 'reddit_comment',
  id,
  source: 'r/worldnews',
  title: null,
  text: 'Eyewitness: about forty trucks.',
  postKey: `p${post}`,
  postTitle: 'Convoy seen crossing',
});
const redditPost = (id: number): Item => ({
  ...base,
  key: `p${id}`,
  kind: 'reddit_post',
  id,
  source: 'r/worldnews',
  title: 'Convoy seen crossing',
  text: '',
});

describe('isReply', () => {
  it('is true for a Reddit comment and for a 4chan reply, false for the first post of a thread and everything else', () => {
    expect(isReply(comment(1, 2))).toBe(true);
    expect(isReply(reply(2, 1))).toBe(true);
    expect(isReply(opening(1))).toBe(false);
    expect(isReply(redditPost(1))).toBe(false);
  });
});

describe('groupItems, 4chan', () => {
  it('puts a thread’s first post first and its replies under it, in one group', () => {
    const groups = groupItems([reply(12, 10), opening(10), reply(11, 10)]);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.header).toBeUndefined();
    expect(groups[0]!.items.map((i) => i.key)).toEqual(['x10', 'x12', 'x11']); // the first post, then the replies in the order given
  });

  it('gives replies whose thread is not in the batch a header with the thread, marked as context only', () => {
    const groups = groupItems([reply(11, 10), reply(12, 10)]);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.header).toBe(
      '[x10] context only, do not label · 4chan/g · TITLE: Anthropic weights thread · Somebody posted a torrent of a lab model.',
    );
    expect(groups[0]!.items.map((i) => i.key)).toEqual(['x11', 'x12']);
  });

  it('keeps two threads apart', () => {
    const groups = groupItems([reply(11, 10), reply(21, 20, { postTitle: 'Another thread' }), opening(10)]);
    expect(groups.map((g) => g.items.map((i) => i.key))).toEqual([['x10', 'x11'], ['x21']]);
  });

  it('a reply whose first post was not found goes alone and carries its thread in its own lines', () => {
    const groups = groupItems([reply(31, null)]);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.header).toBeUndefined();
    expect(render(groups)).toContain('THREAD: Anthropic weights thread · Somebody posted');
  });

  it('does not change how Reddit is grouped', () => {
    const groups = groupItems([comment(1, 5), redditPost(5), comment(2, 7)]);
    expect(groups.map((g) => [g.header ?? null, g.items.map((i) => i.key)])).toEqual([
      [null, ['p5', 'c1']],
      ['[p7] context only, do not label · r/worldnews · TITLE: Convoy seen crossing', ['c2']],
    ]);
  });
});

describe('render, 4chan', () => {
  it('shows a first post with its subject, and its replies indented under it', () => {
    expect(render(groupItems([opening(10), reply(11, 10)]))).toBe(
      [
        '[x10] 4chan thread · 4chan/g · 2026-10-14',
        'TITLE: Anthropic weights thread',
        'TEXT: Somebody posted a torrent of a lab model.',
        '  [x11] reply on x10 · 4chan/g · 2026-10-14',
        '  TEXT: It is real, the hash matches the one from the lab.',
      ].join('\n'),
    );
  });

  it('shows the post a reply answers, when it is not the first post', () => {
    const out = render(groupItems([reply(12, 10, { quote: 'The hash is not the one in the lab’s blog post.' })]));
    expect(out).toContain('REPLYING TO: The hash is not the one in the lab’s blog post.');
    expect(out.indexOf('REPLYING TO')).toBeLessThan(out.indexOf('TEXT:')); // before what the reply says
  });

  it('a group with a header is shown after it, and the header is not an item to label', () => {
    const out = render(groupItems([reply(11, 10)]));
    expect(out.split('\n')[0]).toMatch(/^\[x10\] context only, do not label/);
  });

  it('does not change how a Reddit comment is shown', () => {
    expect(render(groupItems([redditPost(5), comment(1, 5)]))).toBe(
      [
        '[p5] reddit post · r/worldnews · 2026-10-14',
        'TITLE: Convoy seen crossing',
        '  [c1] comment on p5',
        '  TEXT: Eyewitness: about forty trucks.',
      ].join('\n'),
    );
  });
});

describe('batchGroups, 4chan', () => {
  it('splits a long thread, and each part keeps the first post as context (its text, when it has no subject)', () => {
    const op = opening(10, { title: null });
    const replies = Array.from({ length: 5 }, (_, i) => reply(11 + i, 10));
    const batches = batchGroups(groupItems([op, ...replies]), 3);
    expect(
      batches
        .flat()
        .flatMap((g) => g.items)
        .map((i) => i.key),
    ).toEqual(['x10', 'x11', 'x12', 'x13', 'x14', 'x15']);
    expect(batches.length).toBe(2);
    expect(batches[1]![0]!.header).toBe(
      '[x10] context only, do not label · 4chan/g · TITLE: Somebody posted a torrent of a lab model.',
    );
  });
});

describe('triageSystem and triagePromptName', () => {
  it('adds the 4chan paragraph only for 4chan, and names both prompts in what is recorded', () => {
    const plain = triageSystem();
    const chan = triageSystem('chan_post');
    expect(chan.startsWith(plain)).toBe(true);
    expect(chan.length).toBeGreaterThan(plain.length);
    expect(chan).toMatch(/4chan, an anonymous imageboard/);
    expect(plain).not.toMatch(/4chan/);
    expect(triageSystem('reddit_comment')).toBe(plain);
    expect(triagePromptName()).toBe(PROMPTS.triage);
    expect(triagePromptName('chan_post')).toBe(`${PROMPTS.triage}+${PROMPTS.triageChan}`);
  });
});
