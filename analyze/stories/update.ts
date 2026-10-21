// Stage 5: for every story touched in this run, the strong model rewrites title and summary
// and marks each new item as evidence (adds information), restatement (repeats it) or
// unrelated (attached by mistake: removed from the story). A story left with no items is deleted.
import { z } from 'zod';
import { client as sql } from '../../store/db';
import { mapLimited } from '../../collect/_shared/util';
import { EFFORT, LIMITS, MODELS, PROMPTS } from '../config';
import { ARC_COLUMN, clip, loadPrompt, type Item } from '../items';
import { callJson, spend } from '../lib/openrouter';
import type { Touched } from './attach';

const Answer = z.strictObject({
  title: z.string(),
  summary: z.string(),
  items: z.array(
    z.strictObject({ item: z.string(), kind: z.enum(['evidence', 'restatement', 'unrelated']), note: z.string() }),
  ),
});

export interface UpdateResult {
  updated: number;
  calls: number;
  failed: number;
  removed: number; // items detached as unrelated
  deleted: number; // stories left empty and deleted
}

const day = (d: Date) => d.toISOString().slice(0, 10);

function render(title: string, summary: string | null, items: Item[]): string {
  const lines = items.map((i) =>
    [
      `[${i.key}] ${i.kind.replace('_', ' ')} · ${i.source} · ${day(i.publishedAt)}`,
      i.title ? `TITLE: ${clip(i.title, 300)}` : '',
      i.postTitle ? `ON POST: ${clip(i.postTitle, 200)}` : '',
      i.text ? `TEXT: ${clip(i.text)}` : '',
    ]
      .filter(Boolean)
      .join('\n'),
  );
  return `CURRENT TITLE: ${title}\nCURRENT SUMMARY: ${summary ?? '(none yet)'}\n\nNEW ITEMS\n${lines.join('\n\n')}`;
}

export async function updateStories(
  touched: Map<number, Touched>,
  runId: number,
  maxCostUsd: number,
): Promise<UpdateResult> {
  const system = loadPrompt(PROMPTS.update);
  let updated = 0;
  let calls = 0;
  let failed = 0;
  let removed = 0;
  let deleted = 0;

  await mapLimited([...touched.entries()], LIMITS.concurrency, async ([storyId, t]) => {
    if (!t.items.length || spend.usd >= maxCostUsd) return;
    const [story] = await sql<
      { title: string; summary: string | null }[]
    >`SELECT title, summary FROM stories WHERE id = ${storyId}`;
    if (!story) return;
    let answer: z.infer<typeof Answer>;
    try {
      answer = await callJson({
        model: MODELS.update,
        effort: EFFORT.update,
        system,
        user: render(story.title, story.summary, t.items),
        schema: Answer,
        schemaName: 'story_update',
      });
      calls++;
    } catch (e) {
      console.error(`[update] story ${storyId} failed: ${(e as Error).message}`);
      failed++;
      return;
    }
    const byKey = new Map(t.items.map((i) => [i.key, i]));
    await sql.begin(async (tx) => {
      await tx`UPDATE stories SET title = ${clip(answer.title, 200)}, summary = ${clip(answer.summary, 1200)} WHERE id = ${storyId}`;
      for (const a of answer.items) {
        const item = byKey.get(a.item);
        if (!item) continue; // not an item we sent
        if (a.kind === 'unrelated') {
          await tx`
            DELETE FROM story_items
            WHERE story_id = ${storyId} AND run_id = ${runId} AND ${tx(ARC_COLUMN[item.kind])} = ${item.id}`;
          removed++;
          continue;
        }
        await tx`
          UPDATE story_items SET kind = ${a.kind}, note = ${clip(a.note, 300)}
          WHERE story_id = ${storyId} AND run_id = ${runId} AND ${tx(ARC_COLUMN[item.kind])} = ${item.id}`;
      }
      // A story whose only items turned out unrelated doesn't exist.
      const [left] = await tx<{ n: number }[]>`SELECT count(*)::int AS n FROM story_items WHERE story_id = ${storyId}`;
      if (left!.n === 0) {
        await tx`DELETE FROM story_scopes WHERE story_id = ${storyId}`;
        await tx`DELETE FROM stories WHERE id = ${storyId}`;
        deleted++;
      }
    });
    updated++;
  });
  return { updated, calls, failed, removed, deleted };
}
