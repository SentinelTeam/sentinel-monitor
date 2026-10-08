// Stage 3: a small LLM label on every item. Comments go in the same call as their post.
import { z } from 'zod';
import { db } from '../../store/db';
import { itemLabels } from '../../store/schema';
import { chunk, mapLimited } from '../../collect/_shared/util';
import { EFFORT, isValidScope, LIMITS, MODELS, PROMPTS, TOPIC_SCOPES } from '../config';
import { clip, loadPrompt, type Item } from '../items';
import { callJson, spend } from '../lib/openrouter';

export interface Label {
  relevant: boolean;
  score: number;
  scopes: string[];
  reason: string;
}

export const Answer = z.strictObject({
  labels: z.array(
    z.strictObject({
      id: z.string(),
      relevant: z.boolean(),
      score: z.number().int().min(1).max(10),
      scopes: z.array(z.string()),
      reason: z.string(),
    }),
  ),
});

const ARC_FIELD = { news_article: 'newsArticleId', reddit_post: 'redditPostId', reddit_comment: 'redditCommentId', tweet: 'tweetId' } as const;

const day = (d: Date) => d.toISOString().slice(0, 10);

function describe(item: Item, indent = ''): string {
  const head =
    item.kind === 'news_article'
      ? `[${item.key}] news · ${item.source} · ${day(item.publishedAt)}${item.lang ? ` · lang ${item.lang}` : ''}`
      : item.kind === 'reddit_post'
        ? `[${item.key}] reddit post · ${item.source} · ${day(item.publishedAt)}`
        : item.kind === 'tweet'
          ? `[${item.key}] tweet · ${item.source} · ${day(item.publishedAt)}${item.lang && item.lang !== 'en' ? ` · lang ${item.lang}` : ''}`
          : `[${item.key}] comment on ${item.postKey}`;
  const lines = [indent + head];
  if (item.title) lines.push(`${indent}TITLE: ${clip(item.title, 300)}`);
  if (item.text) lines.push(`${indent}TEXT: ${clip(item.text)}`);
  return lines.join('\n');
}

// A group is what must travel together: a news item alone, or a post with its new comments.
interface Group {
  header?: string; // context line for comments whose post isn't labeled in this group
  items: Item[];
}

export function groupItems(items: Item[]): Group[] {
  const posts = new Map(items.filter((i) => i.kind === 'reddit_post').map((p) => [p.key, p]));
  const commentsByPost = new Map<string, Item[]>();
  for (const c of items.filter((i) => i.kind === 'reddit_comment')) {
    const list = commentsByPost.get(c.postKey!) ?? [];
    list.push(c);
    commentsByPost.set(c.postKey!, list);
  }
  const groups: Group[] = items.filter((i) => i.kind === 'news_article' || i.kind === 'tweet').map((n) => ({ items: [n] }));
  for (const post of posts.values()) groups.push({ items: [post, ...(commentsByPost.get(post.key) ?? [])] });
  for (const [postKey, comments] of commentsByPost) {
    if (posts.has(postKey)) continue;
    const c = comments[0]!;
    groups.push({ header: `[${postKey}] context only, do not label · ${c.source} · TITLE: ${clip(c.postTitle, 300)}`, items: comments });
  }
  return groups;
}

// Pack groups into batches of at most `size` labeled items; big groups are split, each part keeping its context.
export function batchGroups(groups: Group[], size: number): Group[][] {
  const parts: Group[] = [];
  for (const g of groups) {
    if (g.items.length <= size) {
      parts.push(g);
      continue;
    }
    // Later parts of a split thread still need the post as context. If the group starts with
    // the post itself, its later parts get a context line for it; otherwise reuse the header.
    const first = g.items[0]!;
    const contextLine =
      g.header ?? `[${first.key}] context only, do not label · ${first.source} · TITLE: ${clip(first.title, 300)}`;
    chunk(g.items, size).forEach((items, i) => parts.push({ header: i === 0 ? g.header : contextLine, items }));
  }
  const batches: Group[][] = [];
  let current: Group[] = [];
  let count = 0;
  for (const p of parts) {
    if (count + p.items.length > size && current.length) {
      batches.push(current);
      current = [];
      count = 0;
    }
    current.push(p);
    count += p.items.length;
  }
  if (current.length) batches.push(current);
  return batches;
}

export function render(batch: Group[]): string {
  return batch
    .map((g) => {
      const lines: string[] = [];
      if (g.header) lines.push(g.header);
      for (const item of g.items) lines.push(describe(item, item.kind === 'reddit_comment' ? '  ' : ''));
      return lines.join('\n');
    })
    .join('\n\n');
}

export interface TriageResult {
  labels: Map<string, Label>; // by item key, every labeled item
  calls: number;
  unlabeled: number; // items the model skipped, or batches not sent because of the cost cap
}

// The triage prompt with the desks filled in. Shared by the stories pipeline and stage 1 of the item pipeline.
export const triageSystem = () =>
  loadPrompt(PROMPTS.triage, {
    TOPIC_SCOPES: Object.entries(TOPIC_SCOPES)
      .map(([k, v]) => `  - ${k}: ${v}`)
      .join('\n'),
  });

export async function triage(items: Item[], runId: number, maxCostUsd: number): Promise<TriageResult> {
  const system = triageSystem();
  const byKey = new Map(items.map((i) => [i.key, i]));
  const labels = new Map<string, Label>();
  let calls = 0;
  let unlabeled = 0;

  await mapLimited(batchGroups(groupItems(items), LIMITS.triageBatch), LIMITS.concurrency, async (batch) => {
    const keys = batch.flatMap((g) => g.items.map((i) => i.key));
    if (spend.usd >= maxCostUsd) {
      unlabeled += keys.length;
      return;
    }
    let answer: z.infer<typeof Answer>;
    try {
      answer = await callJson({
        model: MODELS.triage,
        effort: EFFORT.triage,
        system,
        user: render(batch),
        schema: Answer,
        schemaName: 'triage_labels',
      });
      calls++;
    } catch (e) {
      console.error(`[triage] batch of ${keys.length} failed: ${(e as Error).message}`);
      unlabeled += keys.length;
      return;
    }

    const wanted = new Set(keys);
    const rows: (typeof itemLabels.$inferInsert)[] = [];
    for (const l of answer.labels) {
      const item = byKey.get(l.id);
      if (!item || !wanted.has(l.id)) continue; // an id we didn't ask about
      wanted.delete(l.id);
      const scopes = l.relevant ? [...new Set(l.scopes.filter(isValidScope))] : [];
      const label = { relevant: l.relevant, score: l.score, scopes, reason: l.reason.slice(0, 300) };
      labels.set(l.id, label);
      rows.push({ runId, [ARC_FIELD[item.kind]]: item.id, ...label, model: MODELS.triage });
    }
    unlabeled += wanted.size;
    if (rows.length) await db.insert(itemLabels).values(rows).onConflictDoNothing();
  });

  return { labels, calls, unlabeled };
}
