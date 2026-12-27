// The cost ledger: one row in llm_spend per LLM call; the daily cap is the sum of today's rows (UTC).
import { client as sql } from '../../store/db';
import type { CallOptions } from './openrouter';

type Usage = Parameters<NonNullable<CallOptions<never>['onUsage']>>[0];

// An onUsage callback that records each call under a stage name.
export const recordSpend =
  (
    stage:
      | 'stage1'
      | 'stage2'
      | 'report'
      | 'ask'
      | 'places'
      | 'original'
      | 'novelty'
      | 'signals'
      | 'research'
      | 'connector'
      | 'web-search'
      | 'better-source'
      | 'forecast'
      | 'resolve',
    model: string,
  ) =>
  async (u: Usage) => {
    await sql`
    INSERT INTO llm_spend (stage, model, cost_usd, input_tokens, output_tokens)
    VALUES (${stage}, ${model}, ${u.costUsd.toFixed(6)}, ${u.inputTokens}, ${u.outputTokens})`;
  };

export async function spentToday(): Promise<number> {
  const [row] = await sql<{ spent: string | null }[]>`
    SELECT sum(cost_usd)::text AS spent FROM llm_spend WHERE at >= date_trunc('day', now() AT TIME ZONE 'utc') AT TIME ZONE 'utc'`;
  return Number(row?.spent ?? 0);
}

// The daily budget of the LLM calls, in dollars, from ANALYSIS_DAILY_CAP_USD: a number, or "none" for no cap (undefined). Not set, or
// set to nothing: 20. Anything else is refused, because Number('20usd') is NaN and no spend is ever "at least NaN": a mistyped cap
// used to mean no cap at all, with nothing said.
export const DEFAULT_DAILY_CAP_USD = 20;
export function dailyCapUsd(env: Record<string, string | undefined> = process.env): number | undefined {
  const raw = env.ANALYSIS_DAILY_CAP_USD?.trim();
  if (!raw) return DEFAULT_DAILY_CAP_USD;
  if (raw.toLowerCase() === 'none') return undefined;
  const cap = Number(raw);
  if (!Number.isFinite(cap) || cap < 0) {
    throw new Error(`ANALYSIS_DAILY_CAP_USD is "${raw}": write a number of dollars (20, 7.5) or "none" for no cap`);
  }
  return cap;
}

// True when today's budget is used up. `cap` undefined = no cap.
export async function overBudget(cap: number | undefined): Promise<boolean> {
  return cap !== undefined && (await spentToday()) >= cap;
}
