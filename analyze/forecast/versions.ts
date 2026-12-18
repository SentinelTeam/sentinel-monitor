// Forecasts of the forecasting questions (GitHub issue 31): a probability for each kept question, on the day the question is written, in
// versions that differ only in what the forecaster reads first (1 nothing, 2 the monitor's data, 3 the web, 4 both).
// The forecasting itself is done by forecaster/forecast.py, a small Python program around Metaculus's forecasting-tools: questions in,
// forecasts out. This file chooses the questions, calls it, and stores what it answers in question_forecasts, where a row is never edited.
// What it spends is recorded as its own (llm_spend, stage 'forecast').
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { client as sql } from '../../store/db';
import { MODELS } from '../config';
import { overBudget, recordSpend } from '../lib/spend';

export const FORECASTS = {
  runs: 5, // times the forecaster answers each question; the forecast is the median, the range the smallest and the largest
  minRuns: 3, // a forecast with fewer answers than this is not stored
  parallel: 4, // calls to the model at a time
  versions: [1, 3], // the versions that exist so far
  // Version 3 reads one report per question from a model that searches the web: the one Metaculus's template uses by default.
  researcher: process.env.MODEL_FORECAST_RESEARCHER ?? 'perplexity/sonar-pro',
  forecaster: 'forecasting-tools 0.3.7', // what forecaster/requirements.txt installs
  // How the Python program is started. It reads the request on standard input and needs OPENROUTER_API_KEY.
  command: process.env.FORECASTER_CMD ?? 'docker run --rm -i -e OPENROUTER_API_KEY sentinel-forecaster',
};

// What the forecaster is asked, and what it answers (the header of forecaster/forecast.py).
export interface Ask {
  version: number;
  model: string; // as the Python library names it: "openrouter/openai/gpt-6-sol"
  parser: string;
  researcher: string; // the model that searches the web, in the versions that read it
  runs: number;
  parallel: number;
  questions: { id: number; title: string; resolution: string; deadline: string }[];
}
const Percent = z.number().min(0).max(100);
export const Answer = z.object({
  forecasts: z.array(
    z.object({
      id: z.number(),
      probability: Percent.nullable(),
      low: Percent.nullable(),
      high: Percent.nullable(),
      runs: z.array(z.object({ probability: Percent, rationale: z.string() })),
      research: z.string(),
      costUsd: z.number().nullable(),
      errors: z.array(z.string()),
    }),
  ),
});
export type Answer = z.infer<typeof Answer>;
export type Forecaster = (ask: Ask) => Promise<Answer>;

// The real forecaster: starts the Python program, hands it the request, and reads the line that starts with RESULT.
export const runForecaster: Forecaster = (ask) =>
  new Promise((resolve, reject) => {
    const child = spawn(FORECASTS.command, { shell: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', reject);
    child.on('close', (code) => {
      const line = out.split('\n').find((l) => l.startsWith('RESULT '));
      if (code !== 0 || !line) return reject(new Error(`the forecaster failed (exit ${code}): ${err.trim().slice(-600)}`));
      const read = Answer.safeParse(JSON.parse(line.slice('RESULT '.length)));
      return read.success ? resolve(read.data) : reject(new Error(`the forecaster's answer is not usable: ${read.error.message}`));
    });
    child.stdin.end(JSON.stringify(ask));
  });

// Proof of what was forecast: the question's own hash, the version, the model, the forecast and every run.
export const forecastHash = (f: {
  questionHash: string;
  version: number;
  model: string;
  probability: number;
  runs: { probability: number; rationale: string }[];
}) =>
  createHash('sha256')
    .update([f.questionHash, f.version, f.model, f.probability, JSON.stringify(f.runs)].join('\n'))
    .digest('hex');

export type VersionsOutcome =
  | { status: 'done'; version: number; asked: number; stored: number; failed: number; costUsd: number }
  | { status: 'nothing'; version: number } // no question written today is waiting for this version
  | { status: 'over-budget'; version: number };

// Forecast, in one version, the questions written today that have no forecast in it yet. Only the kept questions of a run that was not
// backfilled, and only on the day (UTC) they were written: a forecast made later could read what happened since, so it is never made.
export async function forecastVersionOnce(
  version: number,
  opts: { forecaster?: Forecaster; dailyCapUsd?: number; now?: Date; log?: (m: string) => void } = {},
): Promise<VersionsOutcome> {
  if (!FORECASTS.versions.includes(version)) throw new Error(`version ${version} is not written yet`);
  const forecaster = opts.forecaster ?? runForecaster;
  const today = (opts.now ?? new Date()).toISOString().slice(0, 10);
  const model = MODELS.research;
  if (await overBudget(opts.dailyCapUsd)) return { status: 'over-budget', version };

  const questions = await sql<{ id: number; title: string; resolution: string; deadline: string; textHash: string }[]>`
    SELECT q.id::int, q.title, q.resolution, q.deadline::text, q.text_hash AS "textHash"
    FROM forecast_questions q JOIN forecast_runs r ON r.id = q.run_id
    WHERE q.kept AND NOT r.backfilled AND (q.created_at AT TIME ZONE 'UTC')::date = ${today}::date
      AND NOT EXISTS (
        SELECT 1 FROM question_forecasts f WHERE f.question_id = q.id AND f.version = ${version} AND f.model = ${model})
    ORDER BY q.id`;
  if (!questions.length) return { status: 'nothing', version };
  opts.log?.(`version ${version}: ${questions.length} questions, ${FORECASTS.runs} runs each, ${model}`);

  const answer = await forecaster({
    version,
    model: `openrouter/${model}`,
    parser: `openrouter/${MODELS.triage}`,
    researcher: `openrouter/${FORECASTS.researcher}`,
    runs: FORECASTS.runs,
    parallel: FORECASTS.parallel,
    questions: questions.map(({ id, title, resolution, deadline }) => ({ id, title, resolution, deadline })),
  });

  let stored = 0;
  let costUsd = 0;
  for (const q of questions) {
    const f = answer.forecasts.find((x) => x.id === q.id);
    if (f?.costUsd) {
      costUsd += f.costUsd;
      // One row for the whole forecast: the Python library gives its cost, not its tokens.
      await recordSpend('forecast', model)({ costUsd: f.costUsd, inputTokens: 0, outputTokens: 0 });
    }
    if (!f || f.probability === null || f.low === null || f.high === null || f.runs.length < FORECASTS.minRuns) {
      opts.log?.(`  question ${q.id}: not stored (${f ? `${f.runs.length} runs; ${f.errors.join('; ').slice(0, 200)}` : 'no answer'})`);
      continue;
    }
    const contentHash = forecastHash({ questionHash: q.textHash, version, model, probability: f.probability, runs: f.runs });
    const rows = await sql`
      INSERT INTO question_forecasts
        (question_id, version, model, forecaster, probability, low, high, runs, research, sources, cost_usd, content_hash)
      VALUES (${q.id}, ${version}, ${model}, ${FORECASTS.forecaster}, ${f.probability}, ${f.low}, ${f.high},
        ${JSON.stringify(f.runs)}::jsonb, ${f.research}, '[]'::jsonb, ${(f.costUsd ?? 0).toFixed(6)}, ${contentHash})
      ON CONFLICT DO NOTHING RETURNING id`;
    stored += rows.length;
    opts.log?.(`  question ${q.id}: ${f.probability}% (${f.low}% to ${f.high}%)  ${q.title.slice(0, 80)}`);
  }
  return { status: 'done', version, asked: questions.length, stored, failed: questions.length - stored, costUsd };
}
