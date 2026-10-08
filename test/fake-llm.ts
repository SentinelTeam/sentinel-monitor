// A stand-in for analyze/lib/openrouter in integration tests: answers instantly, counts calls per stage.
// Use with: vi.mock('<path>/analyze/lib/openrouter', () => import('<path>/test/fake-llm'))
import type { CallOptions } from '../analyze/lib/openrouter';
import type { LlmError } from '../analyze/lib/llm-error';

export const spend = { usd: 0, calls: 0, inputTokens: 0, outputTokens: 0 };
export const calls: Record<string, number> = {};

// Behaviour tests can change: how the fake assigns items to stories.
export const fake = {
  scopes: ['military'] as string[],
  relevant: true, // stage 1: the verdict for every item
  score: 8, // stage 1
  importance: 8, // stage 2
  cost: 0.001, // reported to onUsage for each call
  // Errors to throw, one per call, before answering: a scripted provider outage or bad answer.
  failures: [] as LlmError[],
  // story_assignments: return a story ref ("S12" or "NEW-1") for each item key, given the desk and the cards.
  assign: (_desk: string, _cards: string[], _key: string, _index: number): string => 'NEW-1',
};

const keysIn = (text: string, section?: string) => {
  const part = section ? text.slice(text.indexOf(section)) : text;
  return [...part.matchAll(/^\s*\[([ncpt]\d+)\](?! context only)/gm)].map((m) => m[1]!);
};

export function resetFake() {
  for (const k of Object.keys(calls)) delete calls[k];
  fake.scopes = ['military'];
  fake.relevant = true;
  fake.score = 8;
  fake.importance = 8;
  fake.cost = 0.001;
  fake.failures = [];
  fake.assign = () => 'NEW-1';
}

export async function callJson(opts: CallOptions<never>): Promise<unknown> {
  calls[opts.schemaName] = (calls[opts.schemaName] ?? 0) + 1;
  spend.calls++;
  const failure = fake.failures.shift();
  if (failure) throw failure;
  await opts.onUsage?.({ costUsd: fake.cost, inputTokens: 100, outputTokens: 20 });
  if (opts.schemaName === 'triage_labels') {
    return { labels: keysIn(opts.user).map((id) => ({ id, relevant: fake.relevant, score: fake.score, scopes: fake.relevant ? fake.scopes : [], reason: 'test' })) };
  }
  if (opts.schemaName === 'item_review') {
    return { summary: 'A short summary of the article.', importance: fake.importance, reason: 'test' };
  }
  if (opts.schemaName === 'story_assignments') {
    const desk = /for the "([^"]+)" desk/.exec(opts.system)?.[1] ?? '';
    const cards = [...opts.user.matchAll(/^(S\d+) · /gm)].map((m) => m[1]!);
    const assignments = keysIn(opts.user, 'NEW ITEMS').map((item, i) => ({ item, story: fake.assign(desk, cards, item, i) }));
    const news = [...new Set(assignments.map((a) => a.story).filter((s) => s.startsWith('NEW-')))];
    return { assignments, new_stories: news.map((id) => ({ id, title: `Story ${id}` })) };
  }
  if (opts.schemaName === 'story_update') {
    return { title: 'Updated title', summary: 'Summary.', items: keysIn(opts.user, 'NEW ITEMS').map((item) => ({ item, kind: 'evidence', note: 'n' })) };
  }
  throw new Error(`fake-llm: no answer for ${opts.schemaName}`);
}
