// The shapes of /analysis-settings: what the analysis runs with, what it costs, and a change of model.
import { z } from 'zod';
import { Time } from '../lib/schemas';

// Settings → Analysis: GET /analysis-settings, what the analysis runs with now (read only; api/analysis-settings/settings.ts)

// `spend`: what the calls behind a setting cost, in dollars (UTC today, and the last 7 days); null for a setting that makes no calls.
export const AnalysisSetting = z.strictObject({
  label: z.string(),
  value: z.string(),
  info: z.string(),
  spend: z.strictObject({ today: z.number(), week: z.number() }).nullable(),
  // The name in analyze/config.ts's MODELS when the value is a model a person can change (OpenRouter's id), else null.
  key: z.string().nullable(),
  pin: z.array(z.string()).nullable(), // for a model: the hosts it is pinned to (analyze/lib/routing.ts); null: no pin
  changed: z.strictObject({ by: z.string(), at: Time }).nullable(), // set on this page by whom and when; null: as .env and config.ts say
});
export const AnalysisSettingsSection = z.strictObject({ title: z.string(), settings: z.array(AnalysisSetting) });
export const AnalysisSettings = z.strictObject({ sections: z.array(AnalysisSettingsSection) });
export type AnalysisSettings = z.infer<typeof AnalysisSettings>;

// PUT /analysis-settings/models/:key. hosts: null leaves the pin to the defaults (analyze/lib/routing.ts), a list pins to those hosts, [] pins none.
export const SetModelBody = z.strictObject({
  model: z.string().min(1).max(200),
  hosts: z
    .array(z.string().regex(/^[A-Za-z0-9._-]{1,60}$/))
    .max(20)
    .nullable(),
});

// Settings → Analysis: GET /analysis-settings/usage, what each kind of item costs and yields (api/analysis-settings/usage.ts)

// Items that were queued in the last `days` days, by kind: judged and passed at stage 1, judged and passed (kept) at stage 2. estimateUsd is an
// estimate: the cost of the two stages is recorded by stage, not by item, so it is split between the kinds. perKeptUsd: estimateUsd / passed2.
export const AnalysisUsageKind = z.strictObject({
  kind: z.string(),
  judged1: z.number().int(),
  passed1: z.number().int(),
  judged2: z.number().int(),
  passed2: z.number().int(),
  estimateUsd: z.number(),
  perKeptUsd: z.number().nullable(),
});
// at: when the counts were made (they are kept for ten minutes); null with no database.
export const AnalysisUsage = z.strictObject({
  days: z.number().int(),
  at: Time.nullable(),
  kinds: z.array(AnalysisUsageKind),
});
export type AnalysisUsage = z.infer<typeof AnalysisUsage>;
