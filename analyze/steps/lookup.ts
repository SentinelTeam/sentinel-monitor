// Event lookups (docs/designs/event-lookup.md): an analyst describes an event that just happened; this finds what the kept items say about it and
// has one model write the answer. Steps: embed the description; take the kept items of the last days nearest to it by meaning (their stored
// vectors) and best matching it by words (names and places, which a vector can miss); merge the two; one model call reads them and writes the
// answer. The lookup row is the state (status, lease); a worker that dies loses at most the lookup in hand, which the next one takes over.
import { client as sql } from '../../store/db';
import { LOOKUP, MODELS, EFFORT, NOVELTY, PROMPTS } from '../config';
import { loadPrompt } from '../items';
import { findItems } from '../lib/find-items';
import { isAnswerError } from '../lib/llm-error';
import { cleanCitations, type Found, LookupAnswer, renderFound } from '../lib/lookup';
import { callJson } from '../lib/openrouter';
import { overBudget, recordSpend } from '../lib/spend';

interface Lookup {
  id: number;
  description: string;
  days: number;
  attempts: number;
}

// The oldest lookup no worker holds: a queued one, or one whose worker's lease ran out.
async function claim(owner: string): Promise<Lookup | null> {
  const [row] = await sql<Lookup[]>`
    UPDATE lookups SET status = 'working', lease_owner = ${owner}, lease_expires_at = now() + make_interval(secs => ${LOOKUP.leaseSeconds})
    WHERE id = (
      SELECT id FROM lookups
      WHERE status IN ('queued', 'working') AND (lease_expires_at IS NULL OR lease_expires_at < now())
      ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED)
    RETURNING id::int, description, days::int, attempts::int`;
  return row ?? null;
}

const release = (id: number, owner: string) =>
  sql`UPDATE lookups SET lease_owner = NULL, lease_expires_at = NULL WHERE id = ${id} AND lease_owner = ${owner}`;

// Returns how much work it did (0 = nothing to do, or over budget: the caller waits). A provider failure is thrown after the lease is given
// back: the loop logs it and waits, and nothing is counted against the lookup.
export async function lookupsOnce(owner: string, dailyCapUsd?: number): Promise<number> {
  if (await overBudget(dailyCapUsd)) return 0;
  const lookup = await claim(owner);
  if (!lookup) return 0;
  try {
    await run(lookup);
    return 1;
  } finally {
    await release(lookup.id, owner);
  }
}

// A step went wrong in a way that is the lookup's fault: count it, and fail the lookup after LOOKUP.maxAttempts in a row.
async function badStep(lookup: Lookup, message: string): Promise<void> {
  const [row] = await sql<{ attempts: number }[]>`
    UPDATE lookups SET attempts = attempts + 1 WHERE id = ${lookup.id} AND status = 'working' RETURNING attempts::int`;
  console.error(`[lookup ${lookup.id}] bad step ${row?.attempts ?? '?'} of ${LOOKUP.maxAttempts}: ${message}`);
  if (row && row.attempts >= LOOKUP.maxAttempts)
    await sql`
      UPDATE lookups SET status = 'failed', error = ${message.slice(0, 500)}, finished_at = now()
      WHERE id = ${lookup.id} AND status = 'working'`;
}

async function run(lookup: Lookup): Promise<void> {
  let cost = 0;
  const finish = (result: unknown, found: number) =>
    sql`
      UPDATE lookups SET status = 'done', result = ${JSON.stringify(result)}::jsonb, found = ${found}, finished_at = now(), error = NULL,
        cost_usd = cost_usd + ${cost.toFixed(6)}
      WHERE id = ${lookup.id} AND status = 'working'`;
  const addCost = () =>
    cost ? sql`UPDATE lookups SET cost_usd = cost_usd + ${cost.toFixed(6)} WHERE id = ${lookup.id}` : null;

  let items: Found[];
  try {
    items = await findItems(lookup.description, lookup.days, LOOKUP.maxItems, async (u) => {
      cost += u.costUsd;
      await recordSpend('ask', NOVELTY.model)(u);
    });
  } catch (e) {
    await addCost();
    if (!isAnswerError(e)) throw e;
    return badStep(lookup, (e as Error).message);
  }

  if (!items.length) {
    await finish({ summary: '## What we have\nNothing we have collected is about this event.', items: [] }, 0);
    return;
  }

  let spent = 0;
  try {
    const answer = await callJson({
      model: MODELS.askSummary,
      effort: EFFORT.askSummary,
      system: loadPrompt(PROMPTS.lookup, {
        EVENT: lookup.description.trim(),
        NOTE: `${items.length} items were found for the last ${lookup.days} ${lookup.days === 1 ? 'day' : 'days'}. Some may not be about the event.`,
      }),
      user: renderFound(items),
      schema: LookupAnswer,
      schemaName: 'lookup',
      onUsage: async (u) => {
        spent += u.costUsd;
        await recordSpend('ask', MODELS.askSummary)(u);
      },
    });
    cost += spent;
    const { text, cited } = cleanCitations(answer.summary, new Set(items.map((i) => i.key)));
    await finish({ summary: text, items: items.map((i) => ({ ...i, cited: cited.includes(i.key) })) }, items.length);
  } catch (e) {
    cost += spent;
    await addCost();
    if (!isAnswerError(e)) throw e;
    await badStep(lookup, (e as Error).message);
  }
}
