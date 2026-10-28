// What each kind of item costs and yields over the last days, for Settings → Analysis (read only). The counts are exact, from the states of the
// items (analyze/README.md: stage 1 judges every item, stage 2 the ones that passed it, and what passes stage 2 is kept for the report). The cost
// is an estimate: llm_spend records the cost of each call by stage, not by item, so the cost of stage 1 is split between the kinds by the items
// judged, and the cost of stage 2 (one item a call, with the text of the item) by the characters of text stage 2 read.
import { PIPELINE } from '../analyze/config';
import { client as sql } from '../store/db';
import type { AnalysisUsage } from './contract';
import type { Spend } from './analysis-settings';

export const USAGE_DAYS = 7;

export interface UsageRow {
  kind: string;
  judged1: number;
  passed1: number;
  judged2: number;
  passed2: number;
  chars2: number; // text read by stage 2, in characters
}
export type UsageStore = () => Promise<{ rows: UsageRow[]; at: string | null }>;

// The same window as the spend of the page (7 days), so a total and a per-kind figure can be read together.
export function analysisUsage(rows: UsageRow[], spend: Spend, at: string | null = null): AnalysisUsage {
  const stage1 = spend.stage1?.week ?? 0;
  const stage2 = spend.stage2?.week ?? 0;
  const total1 = rows.reduce((n, r) => n + r.judged1, 0);
  const total2 = rows.reduce((n, r) => n + r.judged2, 0);
  const totalChars = rows.reduce((n, r) => n + r.chars2, 0);
  const order = (k: string) => {
    const i = (PIPELINE.kindPriority as readonly string[]).indexOf(k);
    return i < 0 ? 99 : i;
  };
  return {
    days: USAGE_DAYS,
    at,
    kinds: rows
      .map((r) => {
        const share1 = total1 ? r.judged1 / total1 : 0;
        // Without any recorded text length (older items), by items.
        const share2 = totalChars ? r.chars2 / totalChars : total2 ? r.judged2 / total2 : 0;
        const estimateUsd = stage1 * share1 + stage2 * share2;
        return {
          kind: r.kind,
          judged1: r.judged1,
          passed1: r.passed1,
          judged2: r.judged2,
          passed2: r.passed2,
          estimateUsd,
          perKeptUsd: r.passed2 ? estimateUsd / r.passed2 : null,
        };
      })
      .sort((a, b) => order(a.kind) - order(b.kind)),
  };
}

const KEEP_MS = 10 * 60 * 1000;
let kept: { at: number; rows: UsageRow[] } | null = null;
let counting: Promise<void> | null = null;

// Counting a week of items scans the whole table (about 12 s: most items are rejected at stage 1, so no index helps). So the answer is kept: the
// first call waits for it, and after ten minutes the next call gets the old answer at once and a new count starts in the background.
function count(): Promise<void> {
  counting ??= (async () => {
    try {
      const rows = await sql<UsageRow[]>`
        SELECT kind,
          count(*) FILTER (WHERE state NOT IN ('skipped', 'pending_1', 'failed'))::int AS "judged1",
          count(*) FILTER (WHERE state IN ('pending_2', 'rejected_2', 'ready', 'reported'))::int AS "passed1",
          count(*) FILTER (WHERE state IN ('rejected_2', 'ready', 'reported'))::int AS "judged2",
          count(*) FILTER (WHERE state IN ('ready', 'reported'))::int AS "passed2",
          coalesce(sum(text_chars) FILTER (WHERE state IN ('rejected_2', 'ready', 'reported')), 0)::float AS "chars2"
        FROM analyzable_items
        WHERE enqueued_at > now() - make_interval(days => ${USAGE_DAYS})
        GROUP BY kind`;
      kept = { at: Date.now(), rows: [...rows] };
    } finally {
      counting = null;
    }
  })();
  return counting;
}

export const dbUsage: UsageStore = async () => {
  if (!kept) await count();
  else if (Date.now() - kept.at > KEEP_MS) count().catch((e) => console.error(`[usage] could not count: ${e}`));
  return { rows: kept?.rows ?? [], at: kept ? new Date(kept.at).toISOString() : null };
};

// For a server with no database (the mock source) and for tests that do not care.
export const noUsage: UsageStore = async () => ({ rows: [], at: null });
