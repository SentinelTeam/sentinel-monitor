// Answering a question a person asked about a run (docs/designs/deep-research-log.md, entry 24): one model turn, no tools, from what the run already holds
// (the report, or the report so far, and every source the model was shown). It cannot search. The answer's citations are checked as a report's are: a key the
// run never retrieved is taken out. Pure but for the model turn, which is passed in, so the tests need no network.
import { RESEARCH } from '../config';
import { clip } from '../items';
import { LlmError } from '../lib/llm-error';
import { kindName } from '../lib/lookup';
import { type CitedItem, type CitedPage, type CitedTalk, checkCitations } from './cite';
import { TALK_KIND, hostOf } from './tools';

export interface AnswerSources {
  items: CitedItem[];
  web: CitedPage[];
  talk: CitedTalk[];
}

export interface AnswerInput {
  question: string; // what the person asks now
  runQuestion: string; // what the run was asked
  days: number;
  today: string;
  text: string | null; // the report, or the report so far; null when there is none yet
  sources: AnswerSources; // everything the model was shown, the cited ones marked
  earlier: { question: string; answer: string }[]; // the questions answered before, oldest first
}

const day = (iso: string) => iso.slice(0, 10);
const flat = (s: string, n: number) => clip(s.replace(/\s+/g, ' ').trim(), n);

// One source as the model reads it: its key, what it is, and what it says (a model's summary of an item, a web result's description, a person's own words).
function block(kind: 'item' | 'web' | 'talk', s: CitedItem | CitedPage | CitedTalk): string {
  if (kind === 'item') {
    const i = s as CitedItem;
    return [
      `[${i.key}] ${kindName(i.kind)} · ${i.source} · ${day(i.publishedAt)}`,
      ...(i.title ? [`TITLE: ${flat(i.title, 160)}`] : []),
      `SUMMARY: ${flat(i.summary, 400)}`,
    ].join('\n');
  }
  if (kind === 'web') {
    const w = s as CitedPage;
    return [
      `[${w.key}] web page · ${hostOf(w.url) || 'unknown site'}`,
      `TITLE: ${flat(w.title, 160)}`,
      `DESCRIPTION (not the page): ${flat(w.description, 300)}`,
    ].join('\n');
  }
  const t = s as CitedTalk;
  return [
    `[${t.key}] DISCUSSION, a claim and not a fact · ${TALK_KIND[t.kind] ?? t.kind} · ${t.source}${t.author ? ` · ${t.author}` : ''} · ${day(t.publishedAt)}`,
    `TEXT: ${flat(t.text || (t.title ?? ''), 400)}`,
  ].join('\n');
}

// The message the model answers: the run's question, the report, the sources (the cited ones first, in the order the report cites them, then the rest,
// newest first) up to `maxChars` in all, and the earlier questions. What does not fit is counted, not shown.
export function buildAnswerContext(input: AnswerInput, maxChars = RESEARCH.answerContextChars): string {
  const { sources } = input;
  const order = new Map<string, number>();
  for (const m of (input.text ?? '').matchAll(/\[([ncptxwd]\d+)\]/g))
    if (!order.has(m[1]!)) order.set(m[1]!, order.size);
  const all = [
    ...sources.items.map((s) => ({ s, kind: 'item' as const, at: s.publishedAt })),
    ...sources.web.map((s) => ({ s, kind: 'web' as const, at: '' })),
    ...sources.talk.map((s) => ({ s, kind: 'talk' as const, at: s.publishedAt })),
  ].sort((a, b) => {
    const ca = order.get(a.s.key);
    const cb = order.get(b.s.key);
    if (ca !== undefined || cb !== undefined) return (ca ?? Infinity) - (cb ?? Infinity);
    return b.at.localeCompare(a.at);
  });
  const head = [
    `Today is ${input.today}. The run looked at the last ${input.days} days.`,
    `QUESTION THE RUN WAS ASKED: ${input.runQuestion}`,
    '',
    input.text
      ? `THE REPORT:\n${input.text}`
      : 'THERE IS NO REPORT YET: the run is still going; answer only from the sources.',
  ].join('\n');
  const tail = input.earlier.length
    ? `\n\nEARLIER QUESTIONS AND ANSWERS:\n${input.earlier.map((e) => `Q: ${e.question}\nA: ${flat(e.answer, 700)}`).join('\n\n')}`
    : '';
  const ask = `\n\nTHE QUESTION NOW: ${input.question}`;
  const lines: string[] = [];
  let used = head.length + tail.length + ask.length + 60;
  for (const { s, kind } of all) {
    const b = block(kind, s);
    if (used + b.length + 2 > maxChars) break;
    lines.push(b);
    used += b.length + 2;
  }
  const left = all.length - lines.length;
  const sourcesText = all.length
    ? `\n\nSOURCES (${lines.length}${left ? ` of ${all.length}; ${left} more did not fit` : ''}):\n${lines.join('\n\n')}`
    : '\n\nSOURCES: none.';
  return `${head}${sourcesText}${tail}${ask}`;
}

export interface AnswerDeps {
  prompt: string;
  // One model turn without tools: the messages in, the words out (the worker passes the real one, the tests a scripted one).
  turn: (messages: { role: 'system' | 'user'; content: string }[]) => Promise<string | null>;
}

// The answer with its citations checked. A discussion may be cited anywhere in it (it has no sections); a key never retrieved is taken out, and `removed`
// says how many.
export async function answerQuestion(
  input: AnswerInput,
  deps: AnswerDeps,
): Promise<{ answer: string; removed: number }> {
  const content = await deps.turn([
    { role: 'system', content: deps.prompt },
    { role: 'user', content: buildAnswerContext(input) },
  ]);
  if (!content?.trim()) throw new LlmError('the model gave no answer', 'answer'); // a bad answer, tried again by the worker
  const have = {
    items: new Set(input.sources.items.map((i) => i.key)),
    web: new Set(input.sources.web.map((w) => w.key)),
    talk: new Set(input.sources.talk.map((t) => t.key)),
  };
  const checked = checkCitations(content, have, { talkAnywhere: true });
  return { answer: checked.text, removed: checked.removed };
}
