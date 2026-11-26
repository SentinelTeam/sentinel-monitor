import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { client as sql } from '../../store/db';
import { resetData } from '../../test/db';
import { seedForumThread } from '../../test/analysis';
import { fake, last, resetFake } from '../../test/fake-llm';
import { PIPELINE } from '../config';
import { loadItems, ruleOut } from '../items';
import { enqueue } from '../steps/enqueue';
import { stage1Once } from '../steps/stage1';

vi.mock('../lib/openrouter', () => import('../../test/fake-llm'));

const GOOD = 'A comment with enough words in it to be judged, about how the monitor was fooled.';
const queued = async () =>
  sql`SELECT q.state, q.skip_reason, q.kind FROM analyzable_items q JOIN forum_comments c ON c.id = q.forum_comment_id ORDER BY c.id`;

describe('forum comments: enqueue', () => {
  beforeEach(async () => {
    await resetData();
    PIPELINE.forums.enabled = true;
  });
  afterEach(() => {
    PIPELINE.forums.enabled = false;
  });

  it('queues nothing while the switch is off', async () => {
    PIPELINE.forums.enabled = false;
    await seedForumThread({ comments: [{ text: GOOD }] });
    await enqueue(); // the post is a news article and is queued as one
    expect(await queued()).toHaveLength(0);
    expect((await sql`SELECT kind FROM analyzable_items`).map((r) => r.kind)).toEqual(['news_article']);
  });

  it('queues a comment as an item of its own, and records the ones the rules rule out', async () => {
    await seedForumThread({ comments: [{ text: GOOD }, { text: '+1' }, { text: GOOD, ageHours: 30 }] });
    await enqueue();
    expect((await queued()).map((r) => [r.kind, r.state, r.skip_reason])).toEqual([
      ['forum_comment', 'pending_1', null],
      ['forum_comment', 'skipped', 'too short'],
      ['forum_comment', 'skipped', 'stale'], // older than the comment age (a day), like a Reddit comment
    ]);
  });

  it('on the first pass takes only what was collected in the last day, then everything above it', async () => {
    await seedForumThread({ collectedAgo: '3 days', comments: [{ text: GOOD, ageHours: 72 }] });
    await seedForumThread({ collectedAgo: '1 minute', comments: [{ text: GOOD }] });
    await enqueue();
    expect(await queued()).toHaveLength(1);
    await seedForumThread({ comments: [{ text: GOOD }, { text: GOOD }] });
    await enqueue();
    // The old comment is found as a straggler (below the watermark, no row), but the rules skip it: it is days old.
    expect((await queued()).map((r) => r.state).sort()).toEqual(['pending_1', 'pending_1', 'pending_1', 'skipped']);
    await enqueue();
    expect(await queued()).toHaveLength(4); // nothing twice
  });
});

describe('forum comments: reading', () => {
  beforeEach(resetData);

  it('reads a comment with its forum as source and its post as context: the title and the start of the text', async () => {
    const t = await seedForumThread({
      origin: 'ea-forum',
      title: 'Does caution survive translation?',
      comments: [{ text: GOOD }],
    });
    const [item] = await loadItems('forum_comment', t.commentIds);
    expect(item).toMatchObject({
      kind: 'forum_comment',
      source: 'ea-forum',
      text: GOOD,
      postKey: `n${t.postId}`, // the post is a news article
      postTitle:
        'Does caution survive translation? · The post argues that evaluation awareness distorts what monitors can see.',
    });
    expect(item!.key).toBe(`f${t.commentIds[0]}`);
  });

  it('cuts the post text in the context at PIPELINE.forums.postChars', async () => {
    const t = await seedForumThread({ postBody: 'x'.repeat(2000), comments: [{ text: GOOD }] });
    const [item] = await loadItems('forum_comment', t.commentIds);
    expect(item!.postTitle).toBe(`Models that hide their goals · ${'x'.repeat(PIPELINE.forums.postChars)}`);
  });

  it('is stale after the comment age, like a Reddit comment, and not before', async () => {
    const t = await seedForumThread({ comments: [{ text: GOOD }] });
    const [item] = await loadItems('forum_comment', t.commentIds);
    expect(ruleOut(item!, new Set(), new Date())).toBeNull();
    expect(ruleOut(item!, new Set(), new Date(Date.now() + 26 * 3_600_000))).toBe('stale');
  });
});

describe('forum comments: stage 1', () => {
  beforeEach(async () => {
    await resetData();
    resetFake();
  });
  const states = async () => (await queued()).map((r) => r.state);

  it('shows the model the post as context, labels the comments alone, and names the forum', async () => {
    await seedForumThread({ title: 'Models that hide their goals', comments: [{ text: GOOD, state: 'pending_1' }] });
    expect(await stage1Once('w1')).toBe(1);
    expect(last.user).toMatch(
      /\[n\d+\] context only, do not label · lesswrong · TITLE: Models that hide their goals · The post argues/,
    );
    expect(last.user).toMatch(
      /\n {2}\[f\d+\] forum comment on n\d+ · lesswrong · \d{4}-\d\d-\d\d\n {2}TEXT: A comment with enough words/,
    );
  });

  it('a comment needs a high score of its own unless its post is in play (passed stage 1)', async () => {
    fake.score = 6; // above the pass mark of a post (5), below a comment's own (8)
    await seedForumThread({ comments: [{ text: GOOD, state: 'pending_1' }] });
    await stage1Once('w1');
    expect(await states()).toEqual(['rejected_1']);

    await resetData();
    await seedForumThread({ postState: 'pending_2', comments: [{ text: GOOD, state: 'pending_1' }] });
    await stage1Once('w1');
    expect(await states()).toEqual(['pending_2']); // its post passed stage 1
  });

  it('is not held back by the Reddit comment prefilter (a short comment under a rejected post is still asked)', async () => {
    await seedForumThread({
      postState: 'rejected_1',
      comments: [{ text: 'Short but a real point about monitors.', state: 'pending_1' }],
    });
    await stage1Once('w1');
    expect(last.user).toMatch(/Short but a real point/);
  });

  it('skips a comment that went stale while it waited', async () => {
    await seedForumThread({ comments: [{ text: GOOD, state: 'pending_1', ageHours: 30 }] });
    await stage1Once('w1');
    expect((await queued())[0]).toMatchObject({ state: 'skipped', skip_reason: 'stale-comment' });
  });
});
