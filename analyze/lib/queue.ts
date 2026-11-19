// The work queue over analyzable_items. The rules (docs/designs/analysis-pipeline.md, "Concurrency"):
//   claim      take a batch of items in a state with a lease; FOR UPDATE SKIP LOCKED, so two workers never get the same item
//   write      only while the worker still owns the item (lease_owner), so a worker that was too slow cannot overwrite
//   crash      nothing to clean up: an expired lease makes the item claimable again
//   provider failing: release the item, wait, count nothing. A bad answer counts an attempt; the last one marks it failed.
// No session-level locks: the server connects through PgBouncer in transaction mode, where they do not work.
import { client as sql } from '../../store/db';
import { PIPELINE } from '../config';
import { claimGate } from './comment-filter';
import type { ItemKind } from '../items';

export type WorkState = 'pending_1' | 'pending_2' | 'ready';

export const QUEUE = {
  leaseSeconds: 300, // a batch must be finished, or its lease renewed, within this
  maxAttempts: 3, // bad answers before an item is marked failed
  retryAfterSeconds: 60, // wait before an item that got a bad answer is claimed again
  providerBackoffSeconds: 30, // wait before items released because the provider failed are claimed again
};

export interface Claimed {
  id: number; // analyzable_items.id
  kind: ItemKind;
  itemId: number; // the id in the source table
  attempts: number;
}

interface ClaimRow {
  id: string;
  kind: ItemKind;
  item_id: string;
  attempts: number;
}

// A worker's name in lease_owner: unique per worker loop, so two loops of one process are two workers.
export const workerName = (loop: string) => `${loop}:${process.pid}:${Math.random().toString(36).slice(2, 8)}`;

// The kind a worker should take next: the first in PIPELINE.kindPriority that has an item waiting in the state (an item
// whose lease has not expired is not waiting). One cheap index lookup per kind, in order of value.
export async function nextKind(state: WorkState): Promise<ItemKind | null> {
  for (const kind of PIPELINE.kindPriority) {
    const g = claimGate(state, kind);
    const [row] = await sql`
      SELECT 1 FROM analyzable_items q
      WHERE state = ${state} AND kind = ${kind} AND (lease_expires_at IS NULL OR lease_expires_at < now())
        AND (${!g.gate}::boolean OR enqueued_at < now() - make_interval(mins => ${g.holdMinutes})
             OR EXISTS (SELECT 1 FROM filter_scores f WHERE f.item_id = q.id AND f.model = ${g.model})) LIMIT 1`;
    if (row) return kind;
  }
  return null;
}

// Take up to `limit` waiting items of one kind, newest first (a backlog should not delay what just happened).
export async function claim(state: WorkState, kind: ItemKind, limit: number, owner: string): Promise<Claimed[]> {
  const g = claimGate(state, kind);
  const rows = await sql<ClaimRow[]>`
    UPDATE analyzable_items a
    SET lease_owner = ${owner}, lease_expires_at = now() + make_interval(secs => ${QUEUE.leaseSeconds}), updated_at = now()
    WHERE a.id IN (
      SELECT id FROM analyzable_items q
      WHERE state = ${state} AND kind = ${kind} AND (lease_expires_at IS NULL OR lease_expires_at < now())
        AND (${!g.gate}::boolean OR enqueued_at < now() - make_interval(mins => ${g.holdMinutes})
             OR EXISTS (SELECT 1 FROM filter_scores f WHERE f.item_id = q.id AND f.model = ${g.model}))
      ORDER BY enqueued_at DESC, id DESC
      LIMIT ${limit}
      FOR UPDATE SKIP LOCKED)
    RETURNING a.id::text, a.kind, coalesce(a.news_article_id, a.reddit_post_id, a.reddit_comment_id, a.tweet_id, a.chan_post_id, a.forum_comment_id)::text AS item_id, a.attempts`;
  return rows.map((r) => ({ id: Number(r.id), kind: r.kind, itemId: Number(r.item_id), attempts: r.attempts }));
}

// Give the items back untouched (the provider failed). Nothing is counted; they wait `backoff` seconds.
// Only the owner can release. Returns how many were released.
export async function release(ids: number[], owner: string, backoff = QUEUE.providerBackoffSeconds): Promise<number> {
  if (!ids.length) return 0;
  const rows = await sql`
    UPDATE analyzable_items
    SET lease_owner = NULL, lease_expires_at = now() + make_interval(secs => ${backoff}), updated_at = now()
    WHERE id = ANY(${ids}::bigint[]) AND lease_owner = ${owner}
    RETURNING id`;
  return rows.length;
}

// The model answered, but not usably. Counts an attempt for each item; the last one marks it failed.
export async function badAnswer(ids: number[], owner: string, error: string): Promise<void> {
  if (!ids.length) return;
  await sql`
    UPDATE analyzable_items
    SET attempts = attempts + 1,
        state = CASE WHEN attempts + 1 >= ${QUEUE.maxAttempts} THEN 'failed' ELSE state END,
        last_error = ${error.slice(0, 500)},
        lease_owner = NULL,
        lease_expires_at = now() + make_interval(secs => ${QUEUE.retryAfterSeconds}),
        updated_at = now()
    WHERE id = ANY(${ids}::bigint[]) AND lease_owner = ${owner}`;
}

// A rule decided that stage 1 is not asked (analyze/lib/prefilter.ts): the items end as skipped, with the reason, and carry no label. Only the owner
// can do it, and only for items it still holds in stage 1. Returns how many were skipped.
export async function skipClaimed(ids: number[], owner: string, reason: string): Promise<number> {
  if (!ids.length) return 0;
  const rows = await sql`
    UPDATE analyzable_items
    SET state = 'skipped', skip_reason = ${reason}, last_error = NULL, lease_owner = NULL, lease_expires_at = NULL, updated_at = now()
    WHERE id = ANY(${ids}::bigint[]) AND lease_owner = ${owner} AND state = 'pending_1'
    RETURNING id`;
  return rows.length;
}

// ── writing results: each only if the worker still owns the item ────────

export interface Stage1Result {
  id: number;
  relevant: boolean;
  score: number;
  scopes: string[];
  reason: string;
}

// Stage 1 done: relevant ones go on to stage 2, the others are rejected (label kept).
export async function finishStage1(
  r: Stage1Result,
  owner: string,
  model: string,
  prompt: string,
  passScore: number,
): Promise<boolean> {
  const next = r.relevant && r.score >= passScore ? 'pending_2' : 'rejected_1';
  const rows = await sql`
    UPDATE analyzable_items
    SET state = ${next}, relevant = ${r.relevant}, score_1 = ${r.score}, scopes = ${r.scopes}::text[], reason_1 = ${r.reason},
        model_1 = ${model}, prompt_1 = ${prompt}, last_error = NULL, lease_owner = NULL, lease_expires_at = NULL, updated_at = now()
    WHERE id = ${r.id} AND lease_owner = ${owner}
    RETURNING id`;
  return rows.length === 1;
}

export interface Stage2Result {
  id: number;
  summary: string;
  importance: number;
  reason: string;
  textChars: number;
  oldNews?: boolean; // the model says the item itself is old (review.v2); absent when the prompt did not ask
}

export async function finishStage2(
  r: Stage2Result,
  owner: string,
  model: string,
  prompt: string,
  passImportance: number,
): Promise<boolean> {
  // An old item is rejected whatever its importance: a story from February is not today's news, however big it was.
  const next = r.importance >= passImportance && !r.oldNews ? 'ready' : 'rejected_2';
  const rows = await sql`
    UPDATE analyzable_items
    SET state = ${next}, summary = ${r.summary}, importance = ${r.importance}, reason_2 = ${r.reason}, text_chars = ${r.textChars},
        old_news = ${r.oldNews ?? null},
        model_2 = ${model}, prompt_2 = ${prompt}, last_error = NULL, lease_owner = NULL, lease_expires_at = NULL, updated_at = now()
    WHERE id = ${r.id} AND lease_owner = ${owner}
    RETURNING id`;
  return rows.length === 1;
}

// ── a named lease, for work there must be only one of ───────────────────

// Take the lease `name` for `seconds`, if nobody holds it (or the holder's has expired). Returns whether we have it.
export async function takeLease(name: string, owner: string, seconds: number): Promise<boolean> {
  const rows = await sql`
    INSERT INTO analysis_leases (name, owner, expires_at) VALUES (${name}, ${owner}, now() + make_interval(secs => ${seconds}))
    ON CONFLICT (name) DO UPDATE SET owner = excluded.owner, expires_at = excluded.expires_at
      WHERE analysis_leases.expires_at < now() OR analysis_leases.owner = excluded.owner
    RETURNING name`;
  return rows.length === 1;
}

export async function dropLease(name: string, owner: string): Promise<void> {
  await sql`DELETE FROM analysis_leases WHERE name = ${name} AND owner = ${owner}`;
}
