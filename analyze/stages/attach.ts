// Stage 4: an LLM groups relevant items into stories, one desk (scope) at a time.
import { z } from 'zod';
import { client as sql } from '../../store/db';
import { chunk } from '../../collect/lib/util';
import { EFFORT, LIMITS, MODELS, PROMPTS } from '../config';
import { ARC_COLUMN, clip, loadPrompt, type Item } from '../items';
import { callJson, spend } from '../lib/openrouter';
import type { Label } from './triage';

const Answer = z.strictObject({
  assignments: z.array(z.strictObject({ item: z.string(), story: z.string() })),
  new_stories: z.array(z.strictObject({ id: z.string(), title: z.string() })),
});

export interface Touched {
  isNew: boolean; // created in this run
  items: Item[]; // attached in this run
}

export interface AttachResult {
  touched: Map<number, Touched>; // by story id
  calls: number;
  unassigned: number;
}

interface Card {
  id: number;
  title: string;
  summary: string | null;
  last_seen: string;
}

const day = (d: Date | string) => new Date(d).toISOString().slice(0, 10);
// Raw queries get timestamps as ISO text: drizzle's driver changes how this client handles Date.
const iso = (d: Date | number) => new Date(d).toISOString();

async function storyCards(scope: string, alsoIds: number[]): Promise<Card[]> {
  return sql<Card[]>`
    SELECT s.id::int, s.title, s.summary, s.last_seen::text
    FROM stories s
    WHERE s.merged_into IS NULL AND (
      (s.status = 'open'
        AND s.last_seen > now() - make_interval(days => ${LIMITS.openStoryDays})
        AND s.id IN (SELECT story_id FROM story_scopes WHERE scope = ${scope}))
      OR s.id = ANY(${alsoIds}::bigint[]))
    ORDER BY s.last_seen DESC
    LIMIT ${LIMITS.maxStoryCards + alsoIds.length}`;
}

function render(cards: Card[], items: Item[]): string {
  const storyLines = cards.length
    ? cards.map((c) => `S${c.id} · ${c.title} · last seen ${day(c.last_seen)}${c.summary ? ` · ${clip(c.summary, 220)}` : ''}`).join('\n')
    : '(no open stories yet)';
  const itemLines = items
    .map((i) => {
      const head = `[${i.key}] ${i.kind.replace('_', ' ')} · ${i.source} · ${day(i.publishedAt)}`;
      const body = [i.title ? `TITLE: ${clip(i.title, 300)}` : '', i.postTitle ? `ON POST: ${clip(i.postTitle, 200)}` : '', i.text ? `TEXT: ${clip(i.text)}` : '']
        .filter(Boolean)
        .join('\n');
      return `${head}\n${body}`;
    })
    .join('\n\n');
  return `OPEN STORIES\n${storyLines}\n\nNEW ITEMS\n${itemLines}`;
}

export async function attach(
  items: Item[],
  labels: Map<string, Label>,
  runId: number,
  maxCostUsd: number,
): Promise<AttachResult> {
  const touched = new Map<number, Touched>();
  const storyOfItem = new Map<string, Set<number>>(); // items attached in this run, by key
  let calls = 0;
  let unassigned = 0;

  // Desks with the most new items first.
  const byScope = new Map<string, Item[]>();
  for (const item of items) {
    const label = labels.get(item.key);
    if (!label?.relevant) continue;
    for (const scope of label.scopes) byScope.set(scope, [...(byScope.get(scope) ?? []), item]);
  }
  const scopes = [...byScope.entries()].sort((a, b) => b[1].length - a[1].length);

  // Desks run one after another, so a story created by one desk can be offered to the next.
  for (const [scope, scopeItems] of scopes) {
    const system = loadPrompt(PROMPTS.attach, { SCOPE: scope });
    const sorted = [...scopeItems].sort((a, b) => a.publishedAt.getTime() - b.publishedAt.getTime());
    for (const batch of chunk(sorted, LIMITS.attachBatch)) {
      if (spend.usd >= maxCostUsd) {
        unassigned += batch.length;
        continue;
      }
      const alsoIds = [...new Set(batch.flatMap((i) => [...(storyOfItem.get(i.key) ?? [])]))];
      const cards = await storyCards(scope, alsoIds);
      let answer: z.infer<typeof Answer>;
      try {
        answer = await callJson({
          model: MODELS.attach,
          effort: EFFORT.attach,
          system,
          user: render(cards, batch),
          schema: Answer,
          schemaName: 'story_assignments',
        });
        calls++;
      } catch (e) {
        console.error(`[attach] ${scope}: batch of ${batch.length} failed: ${(e as Error).message}`);
        unassigned += batch.length;
        continue;
      }

      // Keep only answers that refer to items and stories we actually sent.
      const cardIds = new Set(cards.map((c) => `S${c.id}`));
      const newTitles = new Map(answer.new_stories.map((n) => [n.id, n.title]));
      const batchByKey = new Map(batch.map((i) => [i.key, i]));
      const assigned = new Map<string, string>(); // item key → S<id> or NEW-<n>
      for (const a of answer.assignments) {
        if (!batchByKey.has(a.item) || assigned.has(a.item)) continue;
        if (!cardIds.has(a.story) && !newTitles.has(a.story)) continue;
        assigned.set(a.item, a.story);
      }
      unassigned += batch.length - assigned.size;
      if (assigned.size === 0) continue;

      await sql.begin(async (tx) => {
        // New stories that actually received items.
        const storyIdOf = new Map<string, number>();
        for (const [newId, title] of newTitles) {
          const members = [...assigned].filter(([, s]) => s === newId).map(([k]) => batchByKey.get(k)!);
          if (!members.length) continue;
          const times = members.map((m) => m.publishedAt.getTime());
          const [row] = await tx<{ id: number }[]>`
            INSERT INTO stories (title, relevant, first_seen, last_seen, created_run_id)
            VALUES (${clip(title, 200)}, true, ${iso(Math.min(...times))}::timestamptz, ${iso(Math.max(...times))}::timestamptz, ${runId})
            RETURNING id::int`;
          storyIdOf.set(newId, row!.id);
          touched.set(row!.id, { isNew: true, items: [] });
        }
        for (const s of cardIds) storyIdOf.set(s, Number(s.slice(1)));

        for (const [key, storyRef] of assigned) {
          const item = batchByKey.get(key)!;
          const storyId = storyIdOf.get(storyRef)!;
          const inserted = await tx`
            INSERT INTO story_items (story_id, run_id, ${tx(ARC_COLUMN[item.kind])}, kind)
            VALUES (${storyId}, ${runId}, ${item.id}, 'evidence')
            ON CONFLICT DO NOTHING
            RETURNING id`;
          // The story now belongs to this desk too (the moment it became "new for this desk").
          await tx`
            INSERT INTO story_scopes (story_id, scope, relevance, run_id)
            VALUES (${storyId}, ${scope}, ${labels.get(key)!.score}, ${runId})
            ON CONFLICT (story_id, scope) DO UPDATE SET relevance = GREATEST(story_scopes.relevance, excluded.relevance)`;
          await tx`
            UPDATE stories
            SET first_seen = LEAST(first_seen, ${iso(item.publishedAt)}::timestamptz), last_seen = GREATEST(last_seen, ${iso(item.publishedAt)}::timestamptz)
            WHERE id = ${storyId}`;
          if (inserted.length) {
            const t = touched.get(storyId) ?? { isNew: false, items: [] };
            t.items.push(item);
            touched.set(storyId, t);
            storyOfItem.set(key, new Set([...(storyOfItem.get(key) ?? []), storyId]));
          }
        }
      });
    }
  }
  return { touched, calls, unassigned };
}
