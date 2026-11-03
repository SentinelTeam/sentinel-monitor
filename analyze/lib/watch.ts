// What the watcher looks at and when it speaks (analyze/watch-run.ts). The analysis stopped for 37 hours on 2026-10-25 because the
// OpenRouter account ran out of credit, and nothing said so: every call failed, a provider failure is not counted against an item, and the
// queue just stayed still. Three checks, so that this and any other cause of the same silence are caught: the credit (as days of runway at
// the spend of the last 24 hours), the time since a call was paid for, and each collector storing something.
import { client as sql } from '../../store/db';
import { COLLECTORS, describe, lastCollected } from './collect-health';
import { extraOn, extraProblems } from './watch-extra';
import { overBudget } from './spend';

// `fixed` is what is said when the problem goes away. A key is one thing that can be wrong: credit, silence, watcher, or collector:<name>.
export type Problem = { key: string; text: string; fixed: string };

export const WATCH = {
  intervalMs: 5 * 60_000,
  minRunwayDays: Number(process.env.WATCH_MIN_RUNWAY_DAYS ?? 2), // warn when the credit lasts less than this at the spend of the last 24 hours
  lowCreditUsd: Number(process.env.WATCH_LOW_CREDIT_USD ?? 25), // the floor when little was spent lately, so the runway says nothing
  silenceMinutes: Number(process.env.WATCH_SILENCE_MINUTES ?? 60),
  remindMs: Number(process.env.WATCH_REMIND_HOURS ?? 6) * 3_600_000,
};

// Credit left on the OpenRouter account: what was bought minus what was used.
export async function creditLeftUsd(): Promise<number> {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) throw new Error('OPENROUTER_API_KEY is not set');
  const res = await fetch('https://openrouter.ai/api/v1/credits', {
    headers: { authorization: `Bearer ${key}` },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`OpenRouter /credits answered ${res.status}`);
  const { data } = (await res.json()) as { data?: { total_credits?: number; total_usage?: number } };
  if (typeof data?.total_credits !== 'number' || typeof data.total_usage !== 'number') {
    throw new Error('OpenRouter /credits answered in a shape we do not know');
  }
  return data.total_credits - data.total_usage;
}

// Minutes since the last LLM call that was paid for (a row in llm_spend); null when there is none at all.
export async function minutesSinceLastSpend(): Promise<number | null> {
  const [row] = await sql<{ minutes: number | null }[]>`
    SELECT (extract(epoch FROM now() - max(at)) / 60)::float AS minutes FROM llm_spend`;
  return row?.minutes ?? null;
}

// Dollars paid for LLM calls in the last 24 hours.
export async function spentLastDay(): Promise<number> {
  const [row] = await sql<
    { spent: string | null }[]
  >`SELECT sum(cost_usd)::text AS spent FROM llm_spend WHERE at > now() - interval '24 hours'`;
  return Number(row?.spent ?? 0);
}

// Used up, or lasting less than minRunwayDays at the last day's spend (the floor lowCreditUsd when that spend is too small to tell).
export function creditProblem(left: number, spent24h: number): Problem | null {
  const fixed = 'OpenRouter credit is fine again';
  if (left <= 0.5) {
    return {
      key: 'credit',
      fixed,
      text: `OpenRouter credit is used up ($${Math.max(0, left).toFixed(2)} left): every analysis call fails until it is topped up`,
    };
  }
  const days = spent24h >= 1 ? left / spent24h : null;
  if (days !== null ? days >= WATCH.minRunwayDays : left >= WATCH.lowCreditUsd) return null;
  const runway =
    days === null
      ? ''
      : ` ≈ ${days < 1 ? `${Math.round(days * 24)} h` : `${days.toFixed(1)} days`} at the last day's $${spent24h.toFixed(0)}`;
  return { key: 'credit', fixed, text: `OpenRouter credit is low: $${left.toFixed(2)} left${runway}` };
}

// No paid call for a long time while the day's budget is not the reason.
export function silenceProblem(minutes: number | null, overCap: boolean): Problem | null {
  if (overCap || minutes === null || minutes < WATCH.silenceMinutes) return null;
  const h = minutes / 60;
  return {
    key: 'silence',
    fixed: 'Analysis calls are being paid for again',
    text: `No analysis call has been paid for in ${h < 48 ? `${h.toFixed(1)} h` : `${Math.round(h / 24)} d`}: the pipeline looks stopped`,
  };
}

// One look: the problems found now. A check that itself fails is a problem too, never silence.
export async function lookOnce(): Promise<Problem[]> {
  const problems: Problem[] = [];
  try {
    const p = creditProblem(await creditLeftUsd(), await spentLastDay());
    if (p) problems.push(p);
  } catch (e) {
    problems.push({
      key: 'watcher:credit',
      fixed: 'The credit check works again',
      text: `The credit check failed: ${(e as Error).message}`,
    });
  }
  try {
    const cap = process.env.ANALYSIS_DAILY_CAP_USD;
    const p = silenceProblem(
      await minutesSinceLastSpend(),
      await overBudget(cap === 'none' ? undefined : Number(cap ?? 20)),
    );
    if (p) problems.push(p);
  } catch (e) {
    problems.push({
      key: 'watcher:silence',
      fixed: 'The silence check works again',
      text: `The silence check failed: ${(e as Error).message}`,
    });
  }
  try {
    const last = await lastCollected();
    const now = new Date();
    for (const { name } of COLLECTORS) {
      const d = describe(last[name], now, name);
      if (d.stale)
        problems.push({
          key: `collector:${name}`,
          text: `Collector stale: ${d.text}`,
          fixed: `${name} is collecting again`,
        });
    }
  } catch (e) {
    problems.push({
      key: 'watcher:collectors',
      fixed: 'The collector check works again',
      text: `The collector check failed: ${(e as Error).message}`,
    });
  }
  // The checks of watch-extra.ts, off unless WATCH_EXTRA=on.
  if (extraOn()) {
    try {
      problems.push(...(await extraProblems()));
    } catch (e) {
      problems.push({
        key: 'watcher:extra',
        fixed: 'The source and report checks work again',
        text: `The source and report checks failed: ${(e as Error).message}`,
      });
    }
  }
  return problems;
}

// What to say after a look. `told` is when each problem was last announced. A new problem is said at once, a standing one again after
// WATCH.remindMs, and one that went away says so. Pure: returns the messages and the new `told`.
export function messagesFor(
  problems: Problem[],
  told: ReadonlyMap<string, { at: number; fixed: string }>,
  now: number,
): { messages: string[]; told: Map<string, { at: number; fixed: string }> } {
  const next = new Map<string, { at: number; fixed: string }>();
  const messages: string[] = [];
  for (const p of problems) {
    const last = told.get(p.key);
    if (last === undefined || now - last.at >= WATCH.remindMs) {
      messages.push(`${last === undefined ? ':rotating_light:' : ':repeat: still'} ${p.text}`);
      next.set(p.key, { at: now, fixed: p.fixed });
    } else {
      next.set(p.key, { at: last.at, fixed: p.fixed });
    }
  }
  for (const [key, was] of told) if (!next.has(key)) messages.push(`:white_check_mark: ${was.fixed}`);
  return { messages, told: next };
}

// A Slack incoming webhook. Without the address the message only goes to the log.
export async function say(text: string): Promise<void> {
  console.log(`${new Date().toISOString()} [watch] ${text}`);
  const url = process.env.SLACK_WEBHOOK_URL;
  if (!url) return;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text: `sentinel-monitor: ${text}` }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`Slack answered ${res.status}`);
}
