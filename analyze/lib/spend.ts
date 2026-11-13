// The cost ledger: one row in llm_spend per LLM call; the daily cap is the sum of today's rows (UTC).
import { client as sql } from '../../store/db';
import type { CallOptions } from './openrouter';

type Usage = Parameters<NonNullable<CallOptions<never>['onUsage']>>[0];

// An onUsage callback that records each call under a stage name.
export const recordSpend =
  (
    stage: 'stage1' | 'stage2' | 'report' | 'ask' | 'places' | 'original' | 'novelty' | 'signals' | 'research',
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

// True when today's budget is used up. `cap` undefined = no cap.
export async function overBudget(cap: number | undefined): Promise<boolean> {
  return cap !== undefined && (await spentToday()) >= cap;
}
