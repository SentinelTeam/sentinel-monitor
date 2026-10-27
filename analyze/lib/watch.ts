// What the watcher looks at and when it speaks (analyze/watch-run.ts). The analysis stopped for 37 hours on 2026-10-25 because the
// OpenRouter account ran out of credit, and nothing said so: every call failed, a provider failure is not counted against an item, and the
// queue just stayed still. Two checks, so that this and any other cause of the same silence are caught.
import { client as sql } from '../../store/db';
import { overBudget } from './spend';

export type Problem = { key: 'credit' | 'silence' | 'watcher'; text: string };

export const WATCH = {
  intervalMs: 5 * 60_000,
  lowCreditUsd: Number(process.env.WATCH_LOW_CREDIT_USD ?? 25),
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

export function creditProblem(left: number): Problem | null {
  if (left >= WATCH.lowCreditUsd) return null;
  const text =
    left <= 0.5
      ? `OpenRouter credit is used up ($${Math.max(0, left).toFixed(2)} left): every analysis call fails until it is topped up`
      : `OpenRouter credit is low: $${left.toFixed(2)} left (warning below $${WATCH.lowCreditUsd})`;
  return { key: 'credit', text };
}

// No paid call for a long time while the day's budget is not the reason.
export function silenceProblem(minutes: number | null, overCap: boolean): Problem | null {
  if (overCap || minutes === null || minutes < WATCH.silenceMinutes) return null;
  const h = minutes / 60;
  return {
    key: 'silence',
    text: `No analysis call has been paid for in ${h < 48 ? `${h.toFixed(1)} h` : `${Math.round(h / 24)} d`}: the pipeline looks stopped`,
  };
}

// One look: the problems found now. A check that itself fails is a problem too, never silence.
export async function lookOnce(): Promise<Problem[]> {
  const problems: Problem[] = [];
  try {
    const p = creditProblem(await creditLeftUsd());
    if (p) problems.push(p);
  } catch (e) {
    problems.push({ key: 'watcher', text: `The credit check failed: ${(e as Error).message}` });
  }
  try {
    const cap = process.env.ANALYSIS_DAILY_CAP_USD;
    const p = silenceProblem(
      await minutesSinceLastSpend(),
      await overBudget(cap === 'none' ? undefined : Number(cap ?? 20)),
    );
    if (p) problems.push(p);
  } catch (e) {
    problems.push({ key: 'watcher', text: `The silence check failed: ${(e as Error).message}` });
  }
  return problems;
}

// What to say after a look. `told` is when each problem was last announced. A new problem is said at once, a standing one again after
// WATCH.remindMs, and one that went away says so. Pure: returns the messages and the new `told`.
export function messagesFor(
  problems: Problem[],
  told: ReadonlyMap<Problem['key'], number>,
  now: number,
): { messages: string[]; told: Map<Problem['key'], number> } {
  const next = new Map<Problem['key'], number>();
  const messages: string[] = [];
  for (const p of problems) {
    const last = told.get(p.key);
    if (last === undefined || now - last >= WATCH.remindMs) {
      messages.push(`${last === undefined ? ':rotating_light:' : ':repeat: still'} ${p.text}`);
      next.set(p.key, now);
    } else {
      next.set(p.key, last);
    }
  }
  for (const key of told.keys()) {
    if (!next.has(key))
      messages.push(
        `:white_check_mark: ${key === 'credit' ? 'OpenRouter credit is fine again' : key === 'silence' ? 'Analysis calls are being paid for again' : 'The watcher can check again'}`,
      );
  }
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
