// Stage 1: the cheap model reads the title and the start of each item and says relevant or not, with a score and the desks.
// One pass = one batch: claim items of the most valuable kind that has something waiting, ask, write each item's result.
import { PIPELINE, EFFORT, isValidScope, LIMITS, MODELS, COMMENT_FILTER } from '../config';
import { KEY_PREFIX, loadItems } from '../items';
import { client as sql } from '../../store/db';
import { callJson } from '../lib/openrouter';
import { isStaleComment, STALE_REASON } from '../lib/age';
import { filterComments, FILTER_REASON } from '../lib/comment-filter';
import { rejectedPosts, skipsComment, SKIP_REASON } from '../lib/prefilter';
import { nextKind, claim, finishStage1, badAnswer, skipClaimed } from '../lib/queue';
import { overBudget, recordSpend } from '../lib/spend';
import { failBatch } from '../lib/work';
import { Answer, batchGroups, groupItems, isReply, render, triagePromptName, triageSystem } from '../lib/triage';

// The posts, among these keys (p<id>: a Reddit post, x<id>: the first post of a 4chan thread), that passed stage 1 and are still in
// the report's path (not rejected). A comment or a reply under one of them goes to stage 2 even with a middling score: it may carry
// evidence for something that matters.
async function postsInPlay(postKeys: string[]): Promise<Set<string>> {
  const ids = (prefix: string) => [
    ...new Set(postKeys.filter((k) => k.startsWith(prefix)).map((k) => Number(k.slice(1)))),
  ];
  const reddit = ids(KEY_PREFIX.reddit_post);
  const chan = ids(KEY_PREFIX.chan_post);
  const out = new Set<string>();
  if (reddit.length) {
    const rows = await sql<{ id: string }[]>`
      SELECT reddit_post_id::text AS id FROM analyzable_items
      WHERE reddit_post_id = ANY(${reddit}::bigint[]) AND state IN ('pending_2', 'ready', 'reported')`;
    for (const r of rows) out.add(`${KEY_PREFIX.reddit_post}${r.id}`);
  }
  if (chan.length) {
    const rows = await sql<{ id: string }[]>`
      SELECT chan_post_id::text AS id FROM analyzable_items
      WHERE chan_post_id = ANY(${chan}::bigint[]) AND state IN ('pending_2', 'ready', 'reported')`;
    for (const r of rows) out.add(`${KEY_PREFIX.chan_post}${r.id}`);
  }
  return out;
}

// Returns how many items it handled (0 = nothing to do or over budget: the caller waits).
export async function stage1Once(owner: string, dailyCapUsd?: number): Promise<number> {
  if (await overBudget(dailyCapUsd)) return 0;
  const kind = await nextKind('pending_1');
  if (!kind) return 0;
  const claimed = await claim('pending_1', kind, LIMITS.triageBatch, owner);
  if (!claimed.length) return 0;

  const queueIdOf = new Map(claimed.map((c) => [c.itemId, c.id]));
  const ids = claimed.map((c) => c.id);
  let items;
  try {
    items = await loadItems(
      kind,
      claimed.map((c) => c.itemId),
    );
  } catch (e) {
    await failBatch(e, ids, owner, 'stage1');
    return 0;
  }
  const byKey = new Map(items.map((i) => [i.key, i]));

  // An item the source table no longer returns can never be answered: count it, so it ends as failed and is not retried forever.
  const loaded = new Set(items.map((i) => i.id));
  const missing = claimed.filter((c) => !loaded.has(c.itemId)).map((c) => c.id);
  if (missing.length) await badAnswer(missing, owner, 'the item is not in its source table');

  // A comment that is too old is not asked (analyze/lib/age.ts), nor is a short one under a post stage 1 rejected (analyze/lib/prefilter.ts).
  // Any failure here asks for everything, as before.
  let toAsk = items;
  if (kind === 'reddit_comment') {
    try {
      const now = new Date();
      const stale = items.filter((i) => isStaleComment(i.publishedAt, now, PIPELINE.commentMaxAgeHours));
      const staleKeys = new Set(stale.map((i) => i.key));
      const fresh = items.filter((i) => !staleKeys.has(i.key));
      let short: typeof items = [];
      if (PIPELINE.commentPrefilter.enabled) {
        const rejected = await rejectedPosts(fresh.flatMap((i) => (i.postKey ? [i.postKey] : [])));
        short = fresh.filter((i) =>
          skipsComment(
            {
              queueId: queueIdOf.get(i.id)!,
              chars: i.text.trim().length,
              postRejected: !!i.postKey && rejected.has(i.postKey),
            },
            PIPELINE.commentPrefilter,
          ),
        );
      }
      await skipClaimed(
        stale.map((i) => queueIdOf.get(i.id)!),
        owner,
        STALE_REASON,
      );
      await skipClaimed(
        short.map((i) => queueIdOf.get(i.id)!),
        owner,
        SKIP_REASON,
      );
      const shortKeys = new Set(short.map((i) => i.key));
      toAsk = fresh.filter((i) => !shortKeys.has(i.key));
    } catch (e) {
      console.error(
        `${new Date().toISOString()} [stage1] the comment rules failed, asking the model for every comment: ${e}`,
      );
    }
  }

  // The model in front of stage 1 (analyze/lib/comment-filter.ts): a comment it scores below the cut is not asked. Fails open: any error asks them all.
  if (kind === 'reddit_comment' && COMMENT_FILTER.enabled && toAsk.length) {
    try {
      const { skip } = await filterComments(toAsk, queueIdOf);
      await skipClaimed(
        skip.map((i) => queueIdOf.get(i.id)!),
        owner,
        FILTER_REASON,
      );
      const skipKeys = new Set(skip.map((i) => i.key));
      toAsk = toAsk.filter((i) => !skipKeys.has(i.key));
    } catch (e) {
      console.error(
        `${new Date().toISOString()} [stage1] the comment filter failed, asking the model for every comment: ${e}`,
      );
    }
  }

  // Items are at most one batch, but a post's comments are split off when it is long, so go through the batches.
  for (const batch of batchGroups(groupItems(toAsk), LIMITS.triageBatch)) {
    const keys = batch.flatMap((g) => g.items.map((i) => i.key));
    let answer;
    try {
      answer = await callJson({
        model: MODELS.triage,
        effort: EFFORT.triage,
        system: triageSystem(kind),
        user: render(batch),
        schema: Answer,
        schemaName: 'triage_labels',
        answerTries: PIPELINE.answerTries,
        onUsage: recordSpend('stage1', MODELS.triage),
      });
    } catch (e) {
      await failBatch(
        e,
        keys.map((k) => queueIdOf.get(byKey.get(k)!.id)!),
        owner,
        'stage1',
      );
      continue;
    }
    const wanted = new Set(keys);
    const inPlay = await postsInPlay(
      batch.flatMap((g) => g.items).flatMap((i) => (isReply(i) && i.postKey ? [i.postKey] : [])),
    );
    for (const l of answer.labels) {
      const item = byKey.get(l.id);
      if (!item || !wanted.has(l.id)) continue; // an id we did not ask about
      wanted.delete(l.id);
      const scopes = l.relevant ? [...new Set(l.scopes.filter(isValidScope))] : [];
      // A comment, or a 4chan reply, needs a high score of its own unless its post (its thread's first post) is in play.
      const passScore =
        !isReply(item) || (item.postKey && inPlay.has(item.postKey))
          ? PIPELINE.stage1Pass
          : Math.max(PIPELINE.stage1Pass, PIPELINE.commentOwnScore);
      await finishStage1(
        { id: queueIdOf.get(item.id)!, relevant: l.relevant, score: l.score, scopes, reason: l.reason.slice(0, 300) },
        owner,
        MODELS.triage,
        triagePromptName(kind),
        passScore,
      );
    }
    // The model skipped some items: that is a bad answer for those.
    const skipped = [...wanted].map((k) => queueIdOf.get(byKey.get(k)!.id)!);
    if (skipped.length) await badAnswer(skipped, owner, 'the model returned no label for this item');
  }
  return items.length;
}
