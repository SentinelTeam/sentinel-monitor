// Enqueue: give every collected item a row in analyzable_items. Items the rules rule out are recorded as
// 'skipped' (with the reason), so they are not looked at again; the others start at 'pending_1'.
// News is enqueued only once the text service is done with it (collect/news_text).
import { client as sql } from '../../store/db';
import { PIPELINE } from '../config';
import { ARC_COLUMN, readUnqueued, ruleOut, type ItemKind } from '../items';

// 4chan posts only while ANALYSIS_CHAN=on (PIPELINE.chan.enabled), forum comments only while ANALYSIS_FORUMS=on (PIPELINE.forums.enabled).
const kinds = (): ItemKind[] => [
  'news_article',
  'reddit_post',
  'reddit_comment',
  'tweet',
  ...(PIPELINE.chan.enabled ? (['chan_post'] as const) : []),
  ...(PIPELINE.forums.enabled ? (['forum_comment'] as const) : []),
];

// How far back each kind is read when it has nothing in the queue yet. 4chan: a few hours, not days (PIPELINE.chan).
const lookbackDays = (kind: ItemKind) =>
  kind === 'chan_post'
    ? PIPELINE.chan.firstRunLookbackHours / 24
    : kind === 'forum_comment'
      ? PIPELINE.forums.firstRunLookbackHours / 24
      : PIPELINE.enqueueLookbackDays;

export interface EnqueueResult {
  queued: number;
  skipped: number;
  more: boolean; // a kind hit the batch size: call again
}

// The original tweets already in the queue (not skipped): a retweet of one of them is not queued again.
async function queuedOriginals(originals: string[]): Promise<Set<string>> {
  if (!originals.length) return new Set();
  const rows = await sql<{ original: string }[]>`
    SELECT DISTINCT coalesce(t.retweeted_external_id, t.external_id) AS original
    FROM analyzable_items q JOIN tweets t ON t.id = q.tweet_id
    WHERE q.state <> 'skipped' AND coalesce(t.retweeted_external_id, t.external_id) = ANY(${originals}::text[])`;
  return new Set(rows.map((r) => r.original));
}

export async function enqueue(): Promise<EnqueueResult> {
  let queued = 0;
  let skipped = 0;
  let more = false;
  for (const kind of kinds()) {
    const items = await readUnqueued(kind, PIPELINE.enqueueBatch, lookbackDays(kind));
    if (!items.length) continue;
    if (items.length === PIPELINE.enqueueBatch) more = true;

    // Several accounts retweeting one tweet are one item: seed the rule with the originals already queued.
    const seen = await queuedOriginals(items.flatMap((i) => (i.original ? [i.original] : [])));
    const states: string[] = [];
    const reasons: (string | null)[] = [];
    for (const item of items) {
      const why = ruleOut(item, seen);
      states.push(why ? 'skipped' : 'pending_1');
      reasons.push(why);
      if (why) skipped++;
      else queued++;
    }
    const col = ARC_COLUMN[kind];
    await sql`
      INSERT INTO analyzable_items (kind, ${sql(col)}, state, skip_reason)
      SELECT ${kind}, i, s, r FROM unnest(${items.map((i) => i.id)}::bigint[], ${states}::text[], ${reasons}::text[]) AS t(i, s, r)
      ON CONFLICT DO NOTHING`;
  }
  return { queued, skipped, more };
}
