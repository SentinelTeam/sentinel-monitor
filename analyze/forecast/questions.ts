// Forecasting questions from a weekly storyline (GitHub issue 29): draft rough questions, refine each into a full question, verify it.
// The steps and the prompts are adapted from Bosse et al. (2026), "Automating Forecasting Question Generation and Resolution for AI
// Evaluation", https://arxiv.org/abs/2601.22444 (appendix A.8, A.9, A.12 to A.15). Next to it a baseline: one call, no searching.
// Nothing here knows the network or the database: the model turn and the tools are passed in, so a test can script them.
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { ChatMessage, ToolTurn, ToolTurnOptions } from '../lib/openrouter';
import { type Evidence, type Tool, newEvidence } from '../research/tools';

export const FORECAST = {
  drafts: 3, // rough questions kept per storyline
  baseline: 2, // questions the baseline writes per storyline
  minDays: 14, // a question's deadline is at least this far from today
  maxDays: 56, // and at most this far
  agentTurns: 4, // times an agent may ask for tools before it must answer
  agentToolCalls: 6, // tool calls an agent may make in all
  badAnswers: 3, // answers that are not the JSON asked for, before the step fails
  minProbability: 5, // a question the verifier puts at or under this, or at or over maxProbability, is not kept
  maxProbability: 95,
};

// What a question is written from: a storyline of a weekly report.
export interface Seed {
  id: string; // the storyline's id in the weekly, e.g. "military.1"
  headline: string;
  text: string;
  severity?: number;
  regions?: string[];
  dates: string[]; // the days of the daily reports it comes from
}

const Rating = z.enum(['bad', 'meh', 'good', 'great']);
export const Verdict = z.object({
  meaningful: Rating, // a real forecasting task: not trivial, room for disagreement
  unambiguous: Rating, // ten people reading the rule and the source would agree on the outcome
  resolvable: z.enum(['no', 'probably_no', 'probably_yes', 'yes']), // the source will exist at the deadline and settle it
  probability: z.number().min(0).max(100), // a rough estimate of "yes"; stored, not the forecast
  reason: z.string(),
});
export type Verdict = z.infer<typeof Verdict>;

const Draft = z.object({
  questions: z.array(z.object({ question: z.string().min(10), rationale: z.string() })),
});
const Refined = z.object({
  title: z.string().min(10), // the yes/no question
  background: z.string().min(20), // the state of things on the day it was written
  start: z.iso.date(),
  deadline: z.iso.date(),
  resolution: z.string().min(20), // what counts as yes, and how it is settled
  sources: z.array(z.object({ name: z.string().min(2), url: z.string().nullable() })), // what settles it
  used: z.array(z.string()), // keys of what it was written from: n12 (an item of ours), w3 (a web page)
});
const Baseline = z.object({ questions: z.array(Refined) });

export interface Question extends Omit<z.infer<typeof Refined>, 'used'> {
  id: string; // the first characters of the hash of its text
  hash: string; // sha256 of the title, the window and the resolution rule
  origin: 'pipeline' | 'baseline';
  storyline: string; // the seed's id
  draft?: string; // the rough question it was refined from
  used: { key: string; what: string }[];
  problems: string[]; // what the code found wrong with it; it is kept all the same
  verdict?: Verdict;
  kept?: boolean; // the verifier's bar: see `passes`
}

export type Turn = (o: Pick<ToolTurnOptions, 'messages' | 'tools' | 'toolChoice'>) => Promise<ToolTurn>;

export interface Deps {
  turn: Turn;
  makeTools: (evidence: Evidence) => Tool[]; // the tools of one storyline's agents, bound to its evidence
  prompts: { draft: string; refine: string; verify: string; baseline: string };
  today: string; // YYYY-MM-DD
  log?: (message: string) => void;
}

// What an agent did, for the details file: each tool call and how long its result was.
export interface Step {
  step: string;
  calls: { name: string; arguments: string; chars: number }[];
}

export interface StorylineResult {
  seed: Seed;
  drafts: { question: string; rationale: string }[];
  questions: Question[];
  steps: Step[];
  errors: string[]; // steps that failed; the others went on
}

export const addDays = (day: string, n: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export const hashOf = (q: { title: string; start: string; deadline: string; resolution: string }) =>
  createHash('sha256').update([q.title, q.start, q.deadline, q.resolution].join('\n')).digest('hex');

// The JSON object in a model's answer: the text from the first "{" to the last "}", so a code fence or a line before it does no harm.
export function readJson<T>(
  text: string | null,
  schema: z.ZodType<T>,
): { ok: true; value: T } | { ok: false; error: string } {
  const from = text?.indexOf('{') ?? -1;
  const to = text?.lastIndexOf('}') ?? -1;
  if (!text || from < 0 || to <= from) return { ok: false, error: 'it holds no JSON object' };
  let json: unknown;
  try {
    json = JSON.parse(text.slice(from, to + 1));
  } catch {
    return { ok: false, error: 'it is not valid JSON' };
  }
  const parsed = schema.safeParse(json);
  return parsed.success ? { ok: true, value: parsed.data } : { ok: false, error: z.prettifyError(parsed.error) };
}

// One agent: the model may call tools for a few turns, then must answer with the JSON object the prompt describes. With no tools it is one
// call. An answer that is not that JSON is sent back with what was wrong; after FORECAST.badAnswers of them the step fails.
export async function askJson<T>(
  deps: Pick<Deps, 'turn'>,
  schema: z.ZodType<T>,
  messages: ChatMessage[],
  tools: Tool[],
  step?: Step,
  limits: { turns: number; toolCalls: number } = { turns: FORECAST.agentTurns, toolCalls: FORECAST.agentToolCalls },
): Promise<T> {
  let toolCalls = 0;
  let bad = 0;
  let told = false;
  for (let turn = 1; ; turn++) {
    const last = !tools.length || turn > limits.turns || toolCalls >= limits.toolCalls;
    if (last && tools.length && !told) {
      told = true;
      messages.push({ role: 'user', content: 'No more searching. Send your answer now: only the JSON object.' });
    }
    const t = await deps.turn({ messages, tools, toolChoice: last ? 'none' : 'auto' });
    messages.push(t.message);
    if (t.toolCalls.length && !last) {
      const outputs = await Promise.all(
        t.toolCalls.map(async (c) => {
          if (++toolCalls > limits.toolCalls)
            return `Error: no more tool calls are allowed (${limits.toolCalls} at most). Send your answer now.`;
          const tool = tools.find((x) => x.name === c.name);
          const out = tool ? await tool.execute(c.arguments) : `Error: there is no tool named ${c.name}.`;
          step?.calls.push({ name: c.name, arguments: c.arguments, chars: out.length });
          return out;
        }),
      );
      t.toolCalls.forEach((c, i) => messages.push({ role: 'tool', tool_call_id: c.id, content: outputs[i]! }));
      continue;
    }
    const parsed = readJson(t.content, schema);
    if (parsed.ok) return parsed.value;
    if (++bad >= FORECAST.badAnswers) throw new Error(`no usable answer after ${bad} tries: ${parsed.error}`);
    messages.push({
      role: 'user',
      content: `That answer could not be used: ${parsed.error}. Send only the JSON object, nothing before or after it.`,
    });
  }
}

export function seedText(s: Seed): string {
  const facts = [
    s.severity ? `severity ${s.severity} of 10` : '',
    s.regions?.length ? `about ${s.regions.slice(0, 5).join(', ')}` : '',
    `reported ${s.dates[0]}${s.dates.length > 1 ? ` to ${s.dates[s.dates.length - 1]}` : ''}`,
  ].filter(Boolean);
  return `STORYLINE: ${s.headline}\n(${facts.join(' · ')})\n${s.text}`;
}

const windowText = (today: string) =>
  `Today is ${today}. A question's window starts today, and its deadline is between ${addDays(today, FORECAST.minDays)} and ${addDays(today, FORECAST.maxDays)}.`;

// What a key names, in a few words, or null when the run never retrieved it.
function whatIs(key: string, evidence: Evidence): string | null {
  const item = evidence.items.get(key);
  if (item) return `${item.source} · ${item.publishedAt.slice(0, 10)} · ${item.title ?? item.summary.slice(0, 120)}`;
  const web = evidence.web.get(key);
  return web ? `${web.title} · ${web.url}` : null;
}

export function toQuestion(
  r: z.infer<typeof Refined>,
  from: { origin: Question['origin']; storyline: string; draft?: string; today: string; evidence: Evidence },
): Question {
  const problems: string[] = [];
  if (r.start < from.today) problems.push(`the window starts before today (${r.start})`);
  if (r.deadline < addDays(from.today, FORECAST.minDays))
    problems.push(`the deadline is under ${FORECAST.minDays} days away (${r.deadline})`);
  if (r.deadline > addDays(from.today, FORECAST.maxDays))
    problems.push(`the deadline is over ${FORECAST.maxDays} days away (${r.deadline})`);
  if (!r.sources.length) problems.push('it names no resolution source');
  const used: Question['used'] = [];
  for (const key of new Set(r.used.map((k) => k.replace(/[[\]\s]/g, '')))) {
    const what = whatIs(key, from.evidence);
    if (what) used.push({ key, what });
    else problems.push(`it cites ${key}, which was never retrieved`);
  }
  const hash = hashOf(r);
  const { used: _, ...rest } = r;
  return {
    ...rest,
    id: hash.slice(0, 10),
    hash,
    origin: from.origin,
    storyline: from.storyline,
    draft: from.draft,
    used,
    problems,
  };
}

// The verifier's bar. The paper asks for the top answer on every check; our verifier almost never gives "great" twice, so the bar is "good"
// or better on both, a resolution source it found and trusts, and a rough probability that is not near 0 or 100 (a near-certain
// question teaches nothing).
const fine = (r: Verdict['meaningful']) => r === 'good' || r === 'great';
export const passes = (v: Verdict) =>
  fine(v.meaningful) &&
  fine(v.unambiguous) &&
  v.resolvable === 'yes' &&
  v.probability > FORECAST.minProbability &&
  v.probability < FORECAST.maxProbability;

// A question as a model or a person reads it.
export function questionText(
  q: Pick<Question, 'title' | 'background' | 'start' | 'deadline' | 'resolution' | 'sources'>,
) {
  return [
    `QUESTION: ${q.title}`,
    `WINDOW: ${q.start} to ${q.deadline} (UTC)`,
    `BACKGROUND: ${q.background}`,
    `RESOLUTION: ${q.resolution}`,
    `RESOLUTION SOURCES: ${q.sources.map((s) => (s.url ? `${s.name} (${s.url})` : s.name)).join('; ') || '(none named)'}`,
  ].join('\n');
}

// The verifier: an agent that may search, so it can check the background against what is reported today and look at the resolution
// source, instead of judging both from what the model remembers (the first trial's verifier could not search, and marked down every
// question about an outbreak it had never heard of).
export const verifyQuestion = (
  q: Question,
  deps: Pick<Deps, 'turn' | 'prompts' | 'today'>,
  tools: Tool[],
  step?: Step,
) =>
  askJson(
    deps,
    Verdict,
    [
      { role: 'system', content: deps.prompts.verify },
      { role: 'user', content: `Today is ${deps.today}.\n\n${questionText(q)}` },
    ],
    tools,
    step,
  );

// Everything for one storyline: the pipeline's questions, then the baseline's. A step that fails is noted and the rest goes on.
export async function forStoryline(seed: Seed, deps: Deps): Promise<StorylineResult> {
  const evidence = newEvidence(); // shared by the storyline's agents: what the draft found, the refine can cite and read
  const tools = deps.makeTools(evidence);
  const out: StorylineResult = { seed, drafts: [], questions: [], steps: [], errors: [] };
  const context = `${windowText(deps.today)}\n\n${seedText(seed)}`;
  const attempt = async <T>(name: string, fn: (step: Step) => Promise<T>): Promise<T | null> => {
    const step: Step = { step: name, calls: [] };
    out.steps.push(step);
    try {
      return await fn(step);
    } catch (e) {
      out.errors.push(`${name}: ${(e as Error).message}`);
      deps.log?.(`  ${name} failed: ${(e as Error).message}`);
      return null;
    }
  };
  const verify = async (q: Question, name: string) => {
    const v = await attempt(name, (step) => verifyQuestion(q, deps, tools, step));
    if (v) Object.assign(q, { verdict: v, kept: passes(v) });
  };

  const draft = await attempt('draft', (step) =>
    askJson(
      deps,
      Draft,
      [
        { role: 'system', content: deps.prompts.draft },
        { role: 'user', content: context },
      ],
      tools,
      step,
    ),
  );
  out.drafts = draft?.questions.slice(0, FORECAST.drafts) ?? [];
  deps.log?.(`  ${out.drafts.length} drafts`);
  for (const [i, d] of out.drafts.entries()) {
    const refined = await attempt(`refine ${i + 1}`, (step) =>
      askJson(
        deps,
        Refined,
        [
          { role: 'system', content: deps.prompts.refine },
          { role: 'user', content: `${context}\n\nROUGH QUESTION: ${d.question}\nWHY IT WAS PROPOSED: ${d.rationale}` },
        ],
        tools,
        step,
      ),
    );
    if (!refined) continue;
    const q = toQuestion(refined, {
      origin: 'pipeline',
      storyline: seed.id,
      draft: d.question,
      today: deps.today,
      evidence,
    });
    await verify(q, `verify ${i + 1}`);
    out.questions.push(q);
  }

  const baseline = await attempt('baseline', (step) =>
    askJson(
      deps,
      Baseline,
      [
        { role: 'system', content: deps.prompts.baseline },
        { role: 'user', content: context },
      ],
      [],
      step,
    ),
  );
  for (const [i, r] of (baseline?.questions.slice(0, FORECAST.baseline) ?? []).entries()) {
    const q = toQuestion({ ...r, used: [] }, { origin: 'baseline', storyline: seed.id, today: deps.today, evidence });
    await verify(q, `verify baseline ${i + 1}`);
    out.questions.push(q);
  }
  return out;
}

// The file a person rates: every question, the pipeline's and the baseline's mixed, with nothing that says which is which or what the
// verifier thought. The order is by id (a hash), so it is the same every time and tells nothing.
export function ratingSheet(results: StorylineResult[], weekEnd: string): string {
  const headline = new Map(results.map((r) => [r.seed.id, r.seed.headline]));
  const questions = results.flatMap((r) => r.questions).sort((a, b) => a.id.localeCompare(b.id));
  const lines = [
    `# Forecasting questions to rate · weekly report of ${weekEnd}`,
    '',
    `${questions.length} questions from ${results.length} storylines. Rate each from 1 (poor) to 5 (excellent):`,
    '',
    '- **interesting**: would an analyst of global risks want to know the answer?',
    '- **original**: is it more than the obvious question anyone would ask about this storyline?',
    '- **verifiable**: on the deadline, could you find out the answer in about ten minutes?',
    '- **clear resolution**: would two people reading the rule agree on yes or no?',
    '',
  ];
  questions.forEach((q, i) => {
    lines.push(
      `## ${i + 1}. ${q.title}`,
      '',
      `\`${q.id}\` · storyline: ${headline.get(q.storyline) ?? q.storyline}`,
      '',
      `**Window:** ${q.start} to ${q.deadline} (UTC)`,
      '',
      `**Background:** ${q.background}`,
      '',
      `**Resolution:** ${q.resolution}`,
      '',
      `**Resolution sources:** ${q.sources.map((s) => (s.url ? `[${s.name}](${s.url})` : s.name)).join('; ') || '(none named)'}`,
      '',
      'interesting: _ · original: _ · verifiable: _ · clear resolution: _',
      '',
      'notes:',
      '',
    );
  });
  return lines.join('\n');
}
