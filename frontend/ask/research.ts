// Showing a research run: its trace (what the model planned, each search and what it found) and its report. The report's text is read with the
// helpers of ask/lookup.ts (headings, lists, "[n12]" and "[w3]" marks).
import type {
  Research,
  ResearchCheck,
  ResearchLead,
  ResearchQuestion,
  ResearchSession,
  ResearchStep,
  ResearchToolDetail,
} from '../../api/schemas';
import { citeNumbers } from './lookup';

export const DAYS = [1, 3, 7, 14, 30];

export const RESEARCH_STATUS_TEXT: Record<string, string> = {
  queued: 'waiting for the worker',
  working: 'researching',
  waiting: 'waiting for you',
  done: 'done',
  failed: 'failed',
  cancelled: 'cancelled',
};

// One model turn, for "Show internals".
export interface ModelCall {
  role: 'orchestrator' | 'searcher';
  model?: string;
  ms: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  toolCalls: number;
}
export interface ToolCallView {
  name: string;
  query: string;
  found: string[];
  ms?: number; // runs made before the trace recorded the details have neither of these two
  detail?: ResearchToolDetail;
  thought?: string; // the searcher's words before this call: why it used it (runs made before this was recorded have none)
}
export interface SearchView {
  type: 'search';
  id: number;
  question: string;
  why?: string; // the main model's reason for starting this search (runs before it was asked have none)
  tools: ToolCallView[];
  models: ModelCall[]; // the turns of this searcher's model
  model?: string; // the searcher's model
  findings: string | null; // null while the search is still going
}
export type TraceBlock =
  | { type: 'plan'; text: string }
  | { type: 'note'; text: string }
  | { type: 'model'; call: ModelCall } // a turn of the main model
  | SearchView;

// The events in order, with each search's tool calls and findings gathered under it. The searches run at the same time, so their events are
// mixed in the trace; a search is shown where it started.
export function traceBlocks(steps: ResearchStep[]): TraceBlock[] {
  const blocks: TraceBlock[] = [];
  const search = new Map<number, SearchView>();
  const pending = new Map<number, { thought: string; left: number }>(); // a searcher's thought applies to the tool calls of that turn
  for (const s of steps) {
    if (s.kind === 'plan') blocks.push({ type: 'plan', text: s.text });
    else if (s.kind === 'budget') blocks.push({ type: 'note', text: s.message });
    else if (s.kind === 'delegate') {
      const view: SearchView = {
        type: 'search',
        id: s.id,
        question: s.question,
        ...(s.why ? { why: s.why } : {}),
        tools: [],
        models: [],
        findings: null,
      };
      search.set(s.id, view);
      blocks.push(view);
    } else if (s.kind === 'tool') {
      const p = pending.get(s.delegate);
      const thought = p && p.left > 0 ? p.thought : undefined;
      if (p && p.left > 0) p.left -= 1;
      search
        .get(s.delegate)
        ?.tools.push({ name: s.name, query: s.query, found: s.found, ms: s.ms, detail: s.detail, thought });
    } else if (s.kind === 'model') {
      const call: ModelCall = {
        role: s.role,
        model: s.model,
        ms: s.ms,
        inputTokens: s.inputTokens,
        outputTokens: s.outputTokens,
        costUsd: s.costUsd,
        toolCalls: s.toolCalls,
      };
      if (s.delegate !== undefined) {
        const view = search.get(s.delegate);
        if (view) {
          view.models.push(call);
          view.model ??= s.model;
        }
        if (s.thought) pending.set(s.delegate, { thought: s.thought, left: s.toolCalls });
      } else blocks.push({ type: 'model', call });
    } else if (s.kind === 'findings') {
      const view = search.get(s.delegate);
      if (view) view.findings = s.text;
    }
  }
  return blocks;
}

// The same trace as a picture: a row per round, the main model's plan on top, the searches it started under it, and how many leads it raised.
// A run made before the trace had round events is one round.
export interface RoundView {
  round: number;
  model?: string; // the main model
  models: ModelCall[]; // its turns, for the details
  notes: string[]; // budget notes ("writing the report now: ...")
  plans: string[]; // what the main model wrote before delegating, one text per turn that wrote any
  searches: SearchView[];
  leads: number | null; // set once a supervised round has finished
}
export function traceRounds(steps: ResearchStep[]): RoundView[] {
  const searches = new Map<number, SearchView>();
  for (const b of traceBlocks(steps)) if (b.type === 'search') searches.set(b.id, b);
  const rounds: RoundView[] = [];
  let current = null as RoundView | null;
  const open = (round: number) =>
    (current = rounds[rounds.push({ round, models: [], notes: [], plans: [], searches: [], leads: null }) - 1]!);
  for (const s of steps) {
    if (s.kind === 'round') open(s.round);
    else if (s.kind === 'plan') (current ?? open(1)).plans.push(s.text);
    else if (s.kind === 'delegate') {
      const view = searches.get(s.id);
      if (view) (current ?? open(1)).searches.push(view);
    } else if (s.kind === 'budget') {
      (current ?? open(1)).notes.push(s.message);
    } else if (s.kind === 'model' && s.delegate === undefined && current) {
      current.model ??= s.model;
      current.models.push({
        role: s.role,
        model: s.model,
        ms: s.ms,
        inputTokens: s.inputTokens,
        outputTokens: s.outputTokens,
        costUsd: s.costUsd,
        toolCalls: s.toolCalls,
      });
    } else if (s.kind === 'leads') {
      const r = rounds.find((x) => x.round === s.round);
      if (r) r.leads = s.leads.length;
    }
  }
  return rounds;
}

// What a tool call found, in words: "6 web results" or "10 of our items".
export function foundText(name: string, found: string[]): string {
  const n = found.length;
  if (name === 'web_search') return `${n} web ${n === 1 ? 'result' : 'results'}`;
  if (name === 'search_discussions') return `${n} ${n === 1 ? 'post' : 'posts'}`;
  if (name === 'read_thread') return `${n} ${n === 1 ? 'post' : 'posts'} read`;
  if (name === 'read_item') return `${n} ${n === 1 ? 'text' : 'texts'} read`;
  if (name === 'read_page') return n ? 'read' : 'could not be read';
  return `${n} of our ${n === 1 ? 'item' : 'items'}`;
}

export const TOOL_LABEL: Record<string, string> = {
  search_items: 'our items',
  web_search: 'the web',
  search_discussions: 'discussions',
  read_thread: 'thread',
  read_item: 'text of',
  read_page: 'page',
};

// The money spent so far: the last event says it; a run that has not started has spent nothing.
export function spentSoFar(steps: ResearchStep[], costUsd: number): number {
  return Math.max(costUsd, steps.at(-1)?.spent ?? 0);
}

// 4200 ms is "4.2 s"; under a second it stays in milliseconds.
export const seconds = (ms: number): string => (ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);

// One model turn in a line: who, which model, how long, the tokens, the cost and how many tools it asked for.
export function modelLine(c: ModelCall): string {
  const who = c.role === 'orchestrator' ? 'main model' : 'searcher';
  const asked = c.toolCalls === 0 ? 'wrote words' : `asked for ${c.toolCalls} ${c.toolCalls === 1 ? 'tool' : 'tools'}`;
  return [
    c.model ? `${who} (${c.model})` : who,
    seconds(c.ms),
    `${c.inputTokens.toLocaleString('en-US')} tokens in, ${c.outputTokens.toLocaleString('en-US')} out`,
    `$${c.costUsd.toFixed(4)}`,
    asked,
  ].join(' · ');
}

// What happened inside a tool call, one line per stage, in the order it happened.
export function detailLines(d: ResearchToolDetail): string[] {
  if (d.kind === 'web') {
    const hosts = [...new Set(d.results.map((r) => r.host).filter(Boolean))];
    const n = d.results.length;
    return [
      `Brave: ${n} ${n === 1 ? 'result' : 'results'} in ${seconds(d.ms)}${hosts.length ? `, from ${hosts.join(', ')}` : ''}`,
    ];
  }
  if (d.kind === 'talk') {
    const c = d.candidates;
    return [
      `by words (${d.terms.length ? d.terms.join(', ') : 'no usable word'}) in posts: reddit ${c.reddit}, twitter ${c.twitter}, 4chan ${c['4chan']} matches (${seconds(d.ms)})`,
      `kept the ones with enough of the words: ${d.returned} returned${d.slow?.length ? `; too slow, left out: ${d.slow.join(', ')}` : ''}`,
    ];
  }
  if (d.kind === 'thread') {
    return [`${d.source}: ${d.entries} ${d.entries === 1 ? 'reply' : 'replies'} read (${seconds(d.ms)})`];
  }
  const lines = [`the query turned into a vector: ${seconds(d.embedMs)}`];
  lines.push(
    d.vector.candidates === 0
      ? `by meaning: nothing in the last ${d.window} days (${seconds(d.vector.ms)})`
      : `by meaning: the ${d.vector.candidates} nearest, similarity ${d.vector.best?.toFixed(2)} down to ${d.vector.worst?.toFixed(2)} (${seconds(d.vector.ms)})`,
  );
  const m = d.words.candidates;
  lines.push(
    `by words (${d.terms.length ? d.terms.join(', ') : 'no usable word'}): ${m} ${m === 1 ? 'match' : 'matches'} (${seconds(d.words.ms)})`,
  );
  const merged =
    d.collapse.before !== d.collapse.after
      ? `, copies of one headline merged ${d.collapse.before} → ${d.collapse.after}`
      : '';
  lines.push(
    `merged: similarity bar ${d.merge.bar.toFixed(2)}, ${d.merge.kept} passed${merged}; ${d.returned} returned`,
  );
  return lines;
}

// ── a supervised session, as the page shows it while it waits (docs/designs/research-session.md, direction B) ─────────────────────────────

export type LeadChoice = 'follow' | 'agent' | 'drop';

// The leads still to decide: those the last round raised. The earlier ones were decided before the round that followed.
export const openLeads = (run: Pick<Research, 'round'>, session: ResearchSession): ResearchLead[] =>
  session.leads.filter((l) => l.round === run.round);
export const earlierLeads = (run: Pick<Research, 'round'>, session: ResearchSession): ResearchLead[] =>
  session.leads.filter((l) => l.round < run.round);

// What the person chose for a lead; left alone, it is followed. ('agent' is an older choice: the agent's own suggestion decides.)
export const choiceOf = (session: ResearchSession, lead: string): LeadChoice => session.choices[lead] ?? 'follow';
// Whether the person chose anything for the lead.
export const chosen = (session: ResearchSession, lead: string): boolean => session.choices[lead] !== undefined;

// What will happen to a lead in the next round: the choice (followed when left alone), or the agent's own suggestion for the older 'agent' choice.
export const willFollow = (session: ResearchSession, lead: ResearchLead): boolean => {
  const c = choiceOf(session, lead.id);
  return c === 'follow' || (c === 'agent' && lead.suggestion === 'follow');
};

export const KIND_LABEL: Record<string, string> = {
  reddit_post: 'Reddit post',
  reddit_comment: 'Reddit comment',
  tweet: 'tweet',
  chan_post: '4chan post',
};

// Where a lead came from: "[d2] Reddit comment, r/singularity".
export function leadSources(session: ResearchSession, lead: ResearchLead): { key: string; label: string }[] {
  return lead.keys.map((key) => {
    const talk = session.evidence.talk.find((t) => t.key === key);
    if (talk) return { key, label: `${KIND_LABEL[talk.kind] ?? 'post'}, ${talk.source}` };
    const item = session.evidence.items.find((i) => i.key === key);
    if (item) return { key, label: item.source };
    const page = session.evidence.web.find((w) => w.key === key);
    if (page) return { key, label: page.url.replace(/^https?:\/\/(www\.)?/, '').split('/')[0] ?? 'the web' };
    return { key, label: '' };
  });
}

// What came of a lead from an earlier round, in words.
export function leadOutcome(session: ResearchSession, lead: ResearchLead): string {
  const c = choiceOfApplied(session, lead.id);
  if (c === 'drop') return 'dropped by you; the agent does not raise it again';
  if (c === 'follow') return 'followed';
  if (c === 'agent')
    return lead.suggestion === 'follow' ? 'followed, the agent’s suggestion' : 'skipped, the agent’s suggestion';
  return 'followed';
}
// The choice that was in force when the round that followed started: the newest `lead_choice` command for the lead, applied or not.
function choiceOfApplied(session: ResearchSession, lead: string): LeadChoice {
  let out: LeadChoice = 'follow';
  for (const c of session.commands) {
    if (c.kind !== 'lead_choice') continue;
    const a = c.args as { lead?: string; choice?: LeadChoice };
    if (a.lead === lead && a.choice) out = a.choice;
  }
  return out;
}

export interface RoundLine {
  lead: string;
  verb: 'Follow' | 'Skip' | 'Drop';
  text: string;
  by: 'you' | 'agent'; // who decided: the person, or nobody (a lead left alone is followed)
}
// The list in the rail: what the next round will do with each open lead, and who decided it.
export function roundList(run: Pick<Research, 'round'>, session: ResearchSession): RoundLine[] {
  return openLeads(run, session).map((l) => {
    const c = choiceOf(session, l.id);
    if (c === 'follow')
      return { lead: l.id, verb: 'Follow', text: l.text, by: chosen(session, l.id) ? 'you' : 'agent' };
    if (c === 'drop') return { lead: l.id, verb: 'Drop', text: l.text, by: 'you' };
    return { lead: l.id, verb: l.suggestion === 'follow' ? 'Follow' : 'Skip', text: l.text, by: 'agent' };
  });
}

// What the next round will do, in a line: "2 leads to follow · 1 dropped".
export function roundSentence(round: number, lines: RoundLine[]): string {
  const count = (verb: string) => lines.filter((l) => l.verb === verb).length;
  const follow = count('Follow');
  const skip = count('Skip');
  const drop = count('Drop');
  const parts = [
    follow > 0 && `${follow} ${follow === 1 ? 'lead' : 'leads'} to follow`,
    skip > 0 && `${skip} to skip`,
    drop > 0 && `${drop} dropped`,
  ].filter(Boolean);
  return parts.length === 0 ? `Round ${round} has no lead to decide.` : parts.join(' · ');
}

// "This session closes tomorrow, 17 Nov." from the sixth day of waiting; nothing before.
export function closingNotice(closesAt: string | null, now: Date): string | null {
  if (!closesAt) return null;
  const left = Date.parse(closesAt) - now.getTime();
  if (left > 86_400_000) return null;
  const when = new Date(closesAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  return left > 0
    ? `This session closes ${when}. If nothing happens, Sentinel writes the report from what it has.`
    : 'This session is about to close. Sentinel writes the report from what it has.';
}

// ── the conversation of a run (ResearchWorkspace.tsx): drawn from what is already stored, not kept anywhere of its own ─────────────────────────

export type ThreadMessage =
  | { kind: 'question'; text: string }
  // How the question was read before the first search. `waiting`: the session waits for the person to confirm or correct it; `reply`: what they
  // wrote back (null: they confirmed it, or nobody was asked).
  | { kind: 'reading'; text: string; questions: string[]; waiting: boolean; asked: boolean; reply: string | null }
  | {
      kind: 'round';
      round: number;
      running: boolean; // the agent is working on it now
      plan: string | null; // what the main model said it would find out
      searches: number;
      calls: number; // tool calls of the searches
      text: string | null; // the report so far after this round, whole, with its source marks (it is short: the model is asked for under 150 words)
      leads: ResearchLead[]; // what the agents could not check (not the ones the person added)
      notes: string[];
    }
  | { kind: 'lead'; lead: ResearchLead } // a lead the person added: they said it
  | { kind: 'report'; text: string } // the final report is written: its first paragraph (the report is read in the Report view)
  | { kind: 'sent'; check: ResearchCheck } // an agent the person sent to find something out (a check with a question and no lead)
  | { kind: 'qa'; question: ResearchQuestion }; // a question the person asked about the run, and its answer when there is one

// At most n characters, cut at a word.
const clipText = (text: string, n: number): string => {
  const t = text.replace(/\s+/g, ' ').trim();
  if (t.length <= n) return t;
  const cut = t.slice(0, n - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > n * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,;:.\-–—]+$/, '')}…`;
};
// A paragraph as plain words: the source marks ([n12][w3]) and the **bold** marks taken out.
export const plainText = (text: string): string =>
  text
    .replace(/\[[a-z]\d+\]/g, '')
    .replace(/\*\*/g, '')
    .replace(/ +([.,;:])/g, '$1');
// The first paragraph after the heading of a report text ("## Answer so far", "## Answer").
export function firstParagraph(text: string): string | null {
  const body = text.replace(/^\s*#+\s*[^\n]*\n/, '');
  const para = body
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .find((p) => p && !p.startsWith('#') && !p.startsWith('- '));
  return para ? plainText(para) : null;
}

// A supervised session that has said how it reads the question and waits, before any search, for the person to confirm or correct it.
export const isReadingWait = (run: Research): boolean =>
  run.status === 'waiting' && run.round === 0 && run.steps.some((s) => s.kind === 'reading');

// The run as a conversation: the question, then per round what the agent set out to do, what it found (the report so far) and what it could not
// check, with the leads the person added after it, and at the end that the report is written (it is read on the left, where the draft was).
export function threadOf(run: Research): ThreadMessage[] {
  const out: ThreadMessage[] = [{ kind: 'question', text: run.question }];
  const reading = run.steps.find((s) => s.kind === 'reading');
  if (reading && reading.kind === 'reading') {
    // The reply travels with the first `continue` of the session: the one that started round 1.
    const first = (run.session?.commands ?? []).find((c) => c.kind === 'continue');
    const reply = first && typeof first.args.reply === 'string' ? first.args.reply : null;
    out.push({
      kind: 'reading',
      text: reading.text,
      questions: reading.questions,
      waiting: isReadingWait(run),
      asked: run.mode === 'supervised',
      reply,
    });
  }
  const rounds = traceRounds(run.steps);
  const working = run.status === 'queued' || run.status === 'working';
  for (const [i, r] of rounds.entries()) {
    const interim = run.steps.find((s) => s.kind === 'interim' && s.round === r.round);
    const soFar =
      interim && interim.kind === 'interim' ? interim.text.replace(/^\s*#+\s*Answer so far\s*\n/i, '').trim() : '';
    const leads = (run.session?.leads ?? []).filter((l) => l.round === r.round && !l.manual);
    out.push({
      kind: 'round',
      round: r.round,
      running: working && i === rounds.length - 1 && r.leads === null,
      plan: r.plans[0] ? clipText(plainText(r.plans[0]), 320) : null,
      searches: r.searches.length,
      calls: r.searches.reduce((n, s) => n + s.tools.length, 0),
      text: soFar || null,
      leads,
      notes: r.notes,
    });
    for (const l of run.session?.leads ?? []) if (l.round === r.round && l.manual) out.push({ kind: 'lead', lead: l });
  }
  if (run.report) {
    const para = firstParagraph(run.report.text);
    out.push({ kind: 'report', text: para ? clipText(para, 420) : 'The final report is written.' });
  }
  // The agents the person sent out (of the round the session is at) come after the rounds.
  for (const check of run.session?.checks ?? []) if (check.lead === null) out.push({ kind: 'sent', check });
  // The questions come after, in the order they were asked (they are about what the run holds when they are asked, not about one round).
  for (const question of run.questions ?? []) out.push({ kind: 'qa', question });
  return out;
}

// The finished report as markdown, to copy or save: the question, the report with its citations renumbered as the page shows them ([n12] becomes [1]),
// then the sources it cites, one line each with where it is from and where to read it. Null when the run has no report.
// A citation only says the model was given that source: the closing line says so, because the file travels without the page.
export function reportMarkdown(run: Research): string | null {
  const report = run.report;
  if (!report) return null;
  const day = (iso: string) => iso.slice(0, 10);
  const oneLine = (text: string, n: number) => {
    const t = text.replace(/\s+/g, ' ').trim();
    return t.length > n ? `${t.slice(0, n).replace(/\s+\S*$/, '')}…` : t;
  };
  const numbers = citeNumbers(report.text);
  const body = report.text
    .replace(/\[([ncptxwd]\d+)\]/g, (m, key: string) => (numbers.has(key) ? `[${numbers.get(key)}]` : m))
    .trim();
  const lines: { n: number; text: string }[] = [];
  for (const i of report.items.filter((x) => x.cited))
    lines.push({
      n: numbers.get(i.key) ?? 0,
      text: `${oneLine(i.title ?? i.summary, 140)} — ${i.source}, ${day(i.publishedAt)}${(i.url ?? i.discussionUrl) ? ` — ${i.url ?? i.discussionUrl}` : ''}`,
    });
  for (const w of report.web.filter((x) => x.cited))
    lines.push({
      n: numbers.get(w.key) ?? 0,
      text: `${oneLine(w.title, 140)} (a web page; only its description was read) — ${w.url}`,
    });
  for (const t of (report.talk ?? []).filter((x) => x.cited))
    lines.push({
      n: numbers.get(t.key) ?? 0,
      text: `What a person wrote, not a fact: ${t.source}${t.author ? `, ${t.author}` : ''}, ${day(t.publishedAt)} — “${oneLine(t.text || (t.title ?? ''), 140)}”${t.url ? ` — ${t.url}` : ''}`,
    });
  lines.sort((a, b) => a.n - b.n);
  const by = run.createdByName ? `, asked by ${run.createdByName}` : '';
  return [
    `# ${run.question.trim()}`,
    '',
    `*Research ${run.id}, ${day(run.createdAt)}${by}. Our items and the web of the last ${run.days} days.${report.edited ? ` Edited by ${report.edited.by} on ${day(report.edited.at)}.` : ''}*`,
    ...(run.partial
      ? ['', '*This report is partial: the run stopped before it had searched everything it planned.*']
      : []),
    '',
    body,
    ...(lines.length ? ['', '## Sources', '', ...lines.map((l) => `${l.n}. ${l.text}`)] : []),
    '',
    '---',
    '*Written by a model from the sources above. A number shows the model was given that source, not that the source says it: check what matters.*',
    '',
  ].join('\n');
}
