// A stand-in for analyze/lib/openrouter in integration tests: answers instantly, counts calls per stage.
// Use with: vi.mock('<path>/analyze/lib/openrouter', () => import('<path>/test/fake-llm'))
import type { CallOptions } from '../analyze/lib/openrouter';
import type { LlmError } from '../analyze/lib/llm-error';

export const spend = { usd: 0, calls: 0, inputTokens: 0, outputTokens: 0 };
export const calls: Record<string, number> = {};
export const last = { user: '', system: '', answerTries: undefined as number | undefined }; // the prompt and options of the most recent call

// Behaviour tests can change: how the fake assigns items to stories.
export const fake = {
  scopes: ['military'] as string[],
  relevant: true, // stage 1: the verdict for every item
  score: 8, // stage 1
  importance: 8, // stage 2
  originalChoice: 1, // original_pick: the number of the search result it picks (0: none)
  oldNews: false, // stage 2: whether the model calls every item old
  cost: 0.001, // reported to onUsage for each call
  // One entry per call, in order: an error to throw (a scripted provider outage or bad answer), or null to answer normally.
  failures: [] as (LlmError | null)[],
  // ask_filter: whether a tweet passes, given its text (default: all of them).
  askPass: (_text: string): boolean => true,
  // ask_summary: the answer, given the keys of the tweets it was shown (default: cites the first one and one it was not shown).
  askSummary: (keys: string[]): string => `The tweets say something [${keys[0] ?? 't0'}][t999999]. A second sentence.`,
  // lookup: the answer of an event lookup, given the keys of the items it was shown (default: cites the first one and one it was not shown).
  lookupSummary: (keys: string[]): string => `## What we have\nThe items say something [${keys[0] ?? 'n0'}][n999999].`,
  // item_places: the places the fake names for an item, given its text (default: none), and the item ids it leaves out of its answer.
  places: ((_text: string) => []) as (text: string) => { name: string; kind: string; country: string; role: string }[],
  skipPlaces: [] as number[],
  // early_signal_leads: the leads the fake writes, given the user message and the ids of the comments in it (default: none).
  signals: ((_user: string, _commentIds: number[]) => []) as (user: string, commentIds: number[]) => unknown[],
  // report_section: build the points from the item refs the model was given (default: one point with all of them).
  sectionPoints: null as null | ((refs: string[]) => { headline: string; text: string; items: string[] }[]),
  // story_assignments: return a story ref ("S12" or "NEW-1") for each item key, given the desk and the cards.
  assign: (_desk: string, _cards: string[], _key: string, _index: number): string => 'NEW-1',
};

const keysIn = (text: string, section?: string) => {
  const part = section ? text.slice(text.indexOf(section)) : text;
  return [...part.matchAll(/^\s*\[([ncptxf]\d+)\](?! context only)/gm)].map((m) => m[1]!);
};

export function resetFake() {
  for (const k of Object.keys(calls)) delete calls[k];
  fake.scopes = ['military'];
  fake.relevant = true;
  fake.score = 8;
  fake.importance = 8;
  fake.originalChoice = 1;
  fake.oldNews = false;
  fake.cost = 0.001;
  fake.failures = [];
  fake.sectionPoints = null;
  fake.askPass = () => true;
  fake.places = () => [];
  fake.skipPlaces = [];
  fake.signals = () => [];
  fake.lookupSummary = (keys) => `## What we have\nThe items say something [${keys[0] ?? 'n0'}][n999999].`;
  fake.askSummary = (keys) => `The tweets say something [${keys[0] ?? 't0'}][t999999]. A second sentence.`;
  fake.assign = () => 'NEW-1';
}

export async function callJson(opts: CallOptions<never>): Promise<unknown> {
  calls[opts.schemaName] = (calls[opts.schemaName] ?? 0) + 1;
  spend.calls++;
  last.user = opts.user;
  last.system = opts.system;
  last.answerTries = opts.answerTries;
  const failure = fake.failures.shift();
  if (failure) throw failure;
  await opts.onUsage?.({ costUsd: fake.cost, inputTokens: 100, outputTokens: 20 });
  if (opts.schemaName === 'triage_labels') {
    return {
      labels: keysIn(opts.user).map((id) => ({
        id,
        relevant: fake.relevant,
        score: fake.score,
        scopes: fake.relevant ? fake.scopes : [],
        reason: 'test',
      })),
    };
  }
  if (opts.schemaName === 'item_places') {
    const blocks = opts.user
      .split(/\n\n(?=id \d+ \()/)
      .map((b) => /^id (\d+) \([a-z_]+\): ([\s\S]*)$/.exec(b))
      .filter((m): m is RegExpExecArray => m !== null);
    return {
      items: blocks
        .filter((m) => !fake.skipPlaces.includes(Number(m[1])))
        .map((m) => ({ id: Number(m[1]), places: fake.places(m[2]!) })),
    };
  }
  if (opts.schemaName === 'early_signal_leads') {
    const ids = [...opts.user.slice(opts.user.indexOf('COMMENTS:')).matchAll(/^\[(\d+)\] r\//gm)].map((m) =>
      Number(m[1]),
    );
    return { leads: fake.signals(opts.user, ids) };
  }
  if (opts.schemaName === 'ask_filter') {
    const tweets = [...opts.user.matchAll(/^\[(t\d+)\] .*\nTEXT: (.*)$/gm)];
    return { labels: tweets.map((m) => ({ id: m[1]!, pass: fake.askPass(m[2]!), reason: 'test' })) };
  }
  if (opts.schemaName === 'ask_summary') {
    return { summary: fake.askSummary([...opts.user.matchAll(/^\[(t\d+)\] /gm)].map((m) => m[1]!)) };
  }
  if (opts.schemaName === 'lookup') {
    return { summary: fake.lookupSummary([...opts.user.matchAll(/^\[([ncptxf]\d+)\] /gm)].map((m) => m[1]!)) };
  }
  if (opts.schemaName === 'report_section') {
    // one point per desk chunk, holding every item, unless a test says otherwise
    const refs = [...opts.user.matchAll(/^\[(i\d+)\]/gm)].map((m) => m[1]!);
    return {
      points: fake.sectionPoints
        ? fake.sectionPoints(refs)
        : [{ headline: 'A development', text: 'What the items say.', items: refs }],
    };
  }
  if (opts.schemaName === 'original_pick') return { choice: fake.originalChoice, reason: 'test' };
  if (opts.schemaName === 'report_summary') {
    const desks = [...opts.user.matchAll(/^DESK (\S+)/gm)].map((m) => m[1]!);
    const points = [...opts.user.matchAll(/^(\S+\.\d+) · /gm)].map((m) => m[1]!);
    return { summary: 'The day in brief.', section_order: [...desks].reverse(), top: points.slice(0, 2) };
  }
  if (opts.schemaName === 'weekly_section') {
    const refs = [...opts.user.matchAll(/^\[(w\d+)\]/gm)].map((m) => m[1]!);
    return { storylines: [{ headline: 'A development over the week', text: 'How it went.', points: refs }] };
  }
  if (opts.schemaName === 'weekly_grouping') {
    // groups of two points, in the order given
    const refs = [...opts.user.matchAll(/^\[(w\d+)\]/gm)].map((m) => m[1]!);
    return {
      groups: Array.from({ length: Math.ceil(refs.length / 2) }, (_, i) => ({
        headline: `Group ${i + 1}`,
        points: refs.slice(i * 2, i * 2 + 2),
      })),
    };
  }
  if (opts.schemaName === 'weekly_storyline')
    return { headline: 'A written storyline', text: 'How it went, written from its points.' };
  if (opts.schemaName === 'weekly_topic_grouping') {
    // pairs of points; the first group goes to "safety", the rest to "capability", the last to a subcategory that does not exist
    const refs = [...opts.user.matchAll(/^\[(w\d+)\]/gm)].map((m) => m[1]!);
    const groups = Array.from({ length: Math.ceil(refs.length / 2) }, (_, i) => ({
      headline: `Group ${i + 1}`,
      subcategory: i === 0 ? 'safety' : i === Math.ceil(refs.length / 2) - 1 && i > 1 ? 'nonsense' : 'capability',
      points: refs.slice(i * 2, i * 2 + 2),
    }));
    return { groups };
  }
  if (opts.schemaName === 'weekly_topic_brief') {
    const ids = [...opts.user.matchAll(/^(s\d+) · /gm)].map((m) => m[1]!);
    const one = (text: string) => [{ text, sources: [ids[0] ?? 's99', 's999'] }];
    return {
      summary: one('Summary sentence.'),
      themes: one('A theme.'),
      bottom_line: [{ text: 'Where it stands.', sources: [] }],
    };
  }
  if (opts.schemaName === 'weekly_cited_storyline' || opts.schemaName === 'weekly_brief') {
    // two sentences: the first cites the first source it was offered (and an id it was not offered, which must be dropped), the second none
    const ids = [...opts.user.matchAll(/^(s\d+) · /gm)].map((m) => m[1]!);
    return {
      claims: [
        { text: 'First sentence, with a source.', sources: [ids[0] ?? 's99', 's999'] },
        { text: 'Second sentence, with none.', sources: [] },
      ],
    };
  }
  if (opts.schemaName === 'weekly_summary') {
    const desks = [...opts.user.matchAll(/^DESK (\S+)/gm)].map((m) => m[1]!);
    const storylines = [...opts.user.matchAll(/^(\S+\.\d+) · /gm)].map((m) => m[1]!);
    return { summary: 'The week in brief.', section_order: [...desks].reverse(), top: storylines.slice(0, 2) };
  }
  if (opts.schemaName === 'item_review') {
    return {
      reviews: keysIn(opts.user).map((id) => ({
        id,
        summary: 'A short summary of the article.',
        importance: fake.importance,
        reason: 'test',
        old_news: fake.oldNews,
      })),
    };
  }
  if (opts.schemaName === 'story_assignments') {
    const desk = /for the "([^"]+)" desk/.exec(opts.system)?.[1] ?? '';
    const cards = [...opts.user.matchAll(/^(S\d+) · /gm)].map((m) => m[1]!);
    const assignments = keysIn(opts.user, 'NEW ITEMS').map((item, i) => ({
      item,
      story: fake.assign(desk, cards, item, i),
    }));
    const news = [...new Set(assignments.map((a) => a.story).filter((s) => s.startsWith('NEW-')))];
    return { assignments, new_stories: news.map((id) => ({ id, title: `Story ${id}` })) };
  }
  if (opts.schemaName === 'story_update') {
    return {
      title: 'Updated title',
      summary: 'Summary.',
      items: keysIn(opts.user, 'NEW ITEMS').map((item) => ({ item, kind: 'evidence', note: 'n' })),
    };
  }
  throw new Error(`fake-llm: no answer for ${opts.schemaName}`);
}
