// Stage 2: a stronger model reads each item that stage 1 let through, with its full text, and writes a summary and
// an importance score. One pass = one batch (PIPELINE.stage2Batch items) of the most valuable kind that has something waiting.
import { z } from 'zod';
import { EFFORT, MODELS, PIPELINE, PROMPTS } from '../config';
import { clip, loadItems, loadPrompt, type Item, type ItemKind } from '../items';
import { callJson } from '../lib/openrouter';
import { badAnswer, nextKind, claim, finishStage2 } from '../lib/queue';
import { overBudget, recordSpend } from '../lib/spend';
import { failBatch } from '../lib/work';

const Answer = z.strictObject({
  reviews: z.array(
    z.strictObject({
      id: z.string(),
      summary: z.string(),
      importance: z.number().int().min(1).max(10),
      reason: z.string(),
      old_news: z.boolean(),
    }),
  ),
});

const day = (d: Date) => d.toISOString().slice(0, 10);

export function render(items: Item[]): string {
  return items
    .map((i) => {
      const reply = i.kind === 'chan_post' && i.isOp === false;
      const head =
        i.kind === 'reddit_comment' || i.kind === 'forum_comment'
          ? `[${i.key}] ${i.kind === 'forum_comment' ? 'forum comment' : 'comment'} on ${i.postKey} · ${i.source} · ${day(i.publishedAt)}`
          : reply
            ? `[${i.key}] 4chan reply${i.postKey ? ` on ${i.postKey}` : ''} · ${i.source} · ${day(i.publishedAt)}`
            : i.kind === 'chan_post'
              ? `[${i.key}] 4chan thread · ${i.source} · ${day(i.publishedAt)}`
              : `[${i.key}] ${i.kind.replace('_', ' ')} · ${i.source} · ${day(i.publishedAt)}${i.lang && i.lang !== 'en' ? ` · lang ${i.lang}` : ''}`;
      return [
        head,
        i.title ? `TITLE: ${clip(i.title, 300)}` : '',
        i.postTitle ? `${reply ? 'ON THREAD' : 'ON POST'}: ${clip(i.postTitle, 300)}` : '',
        i.quote ? `REPLYING TO: ${clip(i.quote, 200)}` : '',
        i.text ? `TEXT: ${clip(i.text, PIPELINE.stage2Chars)}` : '',
      ]
        .filter(Boolean)
        .join('\n');
    })
    .join('\n\n');
}

// A batch is of one kind, so a kind can add its own paragraph to the prompt (4chan: what these posts are, how much to trust them).
export const reviewSystem = (kind?: ItemKind) =>
  loadPrompt(PROMPTS.review) + (kind === 'chan_post' ? `\n\n${loadPrompt(PROMPTS.reviewChan)}` : '');
export const reviewPromptName = (kind?: ItemKind) =>
  kind === 'chan_post' ? `${PROMPTS.review}+${PROMPTS.reviewChan}` : PROMPTS.review;

// Returns how many items it handled (0 = nothing to do or over budget: the caller waits).
export async function stage2Once(owner: string, dailyCapUsd?: number): Promise<number> {
  if (await overBudget(dailyCapUsd)) return 0;
  const kind = await nextKind('pending_2');
  if (!kind) return 0;
  const claimed = await claim('pending_2', kind, PIPELINE.stage2Batch, owner);
  if (!claimed.length) return 0;

  const ids = claimed.map((c) => c.id);
  let items: Item[];
  try {
    items = await loadItems(
      kind,
      claimed.map((c) => c.itemId),
    );
  } catch (e) {
    await failBatch(e, ids, owner, 'stage2');
    return 0;
  }
  const queueIdOf = new Map(claimed.map((c) => [c.itemId, c.id]));
  const byKey = new Map(items.map((i) => [i.key, i]));
  const loaded = new Set(items.map((i) => i.id));
  const missing = claimed.filter((c) => !loaded.has(c.itemId)).map((c) => c.id);
  if (missing.length) await badAnswer(missing, owner, 'the item is not in its source table');
  if (!items.length) return claimed.length;

  let answer: z.infer<typeof Answer>;
  try {
    answer = await callJson({
      model: MODELS.review,
      effort: EFFORT.review,
      system: reviewSystem(kind),
      user: render(items),
      schema: Answer,
      schemaName: 'item_review',
      answerTries: PIPELINE.answerTries,
      onUsage: recordSpend('stage2', MODELS.review),
    });
  } catch (e) {
    await failBatch(
      e,
      items.map((i) => queueIdOf.get(i.id)!),
      owner,
      'stage2',
    );
    return claimed.length;
  }

  const wanted = new Set(items.map((i) => i.key));
  for (const r of answer.reviews) {
    const item = byKey.get(r.id);
    if (!item || !wanted.has(r.id)) continue;
    wanted.delete(r.id);
    await finishStage2(
      {
        id: queueIdOf.get(item.id)!,
        summary: r.summary.slice(0, 1500),
        importance: r.importance,
        reason: r.reason.slice(0, 300),
        textChars: Math.min(item.text.length, PIPELINE.stage2Chars),
        oldNews: r.old_news,
      },
      owner,
      MODELS.review,
      reviewPromptName(kind),
      PIPELINE.stage2Pass,
    );
  }
  const skipped = [...wanted].map((k) => queueIdOf.get(byKey.get(k)!.id)!);
  if (skipped.length) await badAnswer(skipped, owner, 'the model returned no review for this item');
  return claimed.length;
}
