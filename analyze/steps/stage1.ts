// Stage 1: the cheap model reads the title and the start of each item and says relevant or not, with a score and the desks.
// One pass = one batch: claim items of the most valuable kind that has something waiting, ask, write each item's result.
import { PIPELINE, EFFORT, isValidScope, LIMITS, MODELS, PROMPTS } from '../config';
import { loadItems } from '../items';
import { client as sql } from '../../store/db';
import { callJson } from '../lib/openrouter';
import { nextKind, claim, finishStage1, badAnswer } from '../lib/queue';
import { overBudget, recordSpend } from '../lib/spend';
import { failBatch } from '../lib/work';
import { Answer, batchGroups, groupItems, render, triageSystem } from '../stages/triage';

// The posts, among these ids, that passed stage 1 and are still in the report's path (not rejected). A comment under one of
// them goes to stage 2 even with a middling score: it may carry evidence for something that matters.
async function postsInPlay(postIds: number[]): Promise<Set<number>> {
  if (!postIds.length) return new Set();
  const rows = await sql<{ id: string }[]>`
    SELECT reddit_post_id::text AS id FROM analyzable_items
    WHERE reddit_post_id = ANY(${postIds}::bigint[]) AND state IN ('pending_2', 'ready', 'reported')`;
  return new Set(rows.map((r) => Number(r.id)));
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
    items = await loadItems(kind, claimed.map((c) => c.itemId));
  } catch (e) {
    await failBatch(e, ids, owner, 'stage1');
    return 0;
  }
  const byKey = new Map(items.map((i) => [i.key, i]));

  // An item the source table no longer returns can never be answered: count it, so it ends as failed and is not retried forever.
  const loaded = new Set(items.map((i) => i.id));
  const missing = claimed.filter((c) => !loaded.has(c.itemId)).map((c) => c.id);
  if (missing.length) await badAnswer(missing, owner, 'the item is not in its source table');

  // Items are at most one batch, but a post's comments are split off when it is long, so go through the batches.
  for (const batch of batchGroups(groupItems(items), LIMITS.triageBatch)) {
    const keys = batch.flatMap((g) => g.items.map((i) => i.key));
    let answer;
    try {
      answer = await callJson({
        model: MODELS.triage,
        effort: EFFORT.triage,
        system: triageSystem(),
        user: render(batch),
        schema: Answer,
        schemaName: 'triage_labels',
        onUsage: recordSpend('stage1', MODELS.triage),
      });
    } catch (e) {
      await failBatch(e, keys.map((k) => queueIdOf.get(byKey.get(k)!.id)!), owner, 'stage1');
      continue;
    }
    const wanted = new Set(keys);
    const inPlay = await postsInPlay(batch.flatMap((g) => g.items).flatMap((i) => (i.kind === 'reddit_comment' && i.postKey ? [Number(i.postKey.slice(1))] : [])));
    for (const l of answer.labels) {
      const item = byKey.get(l.id);
      if (!item || !wanted.has(l.id)) continue; // an id we did not ask about
      wanted.delete(l.id);
      const scopes = l.relevant ? [...new Set(l.scopes.filter(isValidScope))] : [];
      // A comment needs a high score of its own unless its post is in play.
      const passScore = item.kind !== 'reddit_comment' || inPlay.has(Number(item.postKey?.slice(1))) ? PIPELINE.stage1Pass : Math.max(PIPELINE.stage1Pass, PIPELINE.commentOwnScore);
      await finishStage1(
        { id: queueIdOf.get(item.id)!, relevant: l.relevant, score: l.score, scopes, reason: l.reason.slice(0, 300) },
        owner, MODELS.triage, PROMPTS.triage, passScore,
      );
    }
    // The model skipped some items: that is a bad answer for those.
    const skipped = [...wanted].map((k) => queueIdOf.get(byKey.get(k)!.id)!);
    if (skipped.length) await badAnswer(skipped, owner, 'the model returned no label for this item');
  }
  return items.length;
}
