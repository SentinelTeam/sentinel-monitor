import { traceRounds } from './research';
import { describe, expect, it } from 'vitest';
import type { Research, ResearchLead, ResearchSession, ResearchStep } from '../../api/schemas';
import {
  type SearchView,
  TOOL_LABEL,
  choiceOf,
  closingNotice,
  detailLines,
  earlierLeads,
  leadOutcome,
  leadSources,
  openLeads,
  roundList,
  willFollow,
  foundText,
  modelLine,
  seconds,
  spentSoFar,
  isReadingWait,
  threadOf,
  firstParagraph,
  traceBlocks,
  reportMarkdown,
} from './research';

const at = '2026-11-13T08:00:00.000Z';
const steps: ResearchStep[] = [
  { at, spent: 0, kind: 'start', question: 'q', days: 7, capUsd: 0.25 },
  { at, spent: 0.004, kind: 'plan', text: 'Find the report.' },
  { at, spent: 0.004, kind: 'delegate', id: 1, question: 'Who reported it?' },
  { at, spent: 0.004, kind: 'delegate', id: 2, question: 'What does the original say?' },
  { at, spent: 0.01, kind: 'tool', delegate: 2, name: 'web_search', query: 'metr', found: ['w1', 'w2'] },
  { at, spent: 0.01, kind: 'tool', delegate: 1, name: 'search_items', query: 'metr report', found: ['n1'] },
  { at, spent: 0.02, kind: 'findings', delegate: 1, text: 'The Verge [n1].' },
  { at, spent: 0.03, kind: 'budget', message: 'writing the report now: the budget for searching is used up' },
];

describe('traceBlocks', () => {
  it('orders plan, searches and notes as they began, and gathers each search’s tools and findings under it', () => {
    const blocks = traceBlocks(steps);
    expect(blocks.map((b) => b.type)).toEqual(['plan', 'search', 'search', 'note']);
    const [, one, two] = blocks as [unknown, import('./research').SearchView, import('./research').SearchView];
    expect(one).toMatchObject({ id: 1, tools: [{ name: 'search_items', found: ['n1'] }], findings: 'The Verge [n1].' });
    expect(two).toMatchObject({ id: 2, tools: [{ name: 'web_search' }], findings: null }); // still going
  });

  it('is empty for a run that has not started', () => {
    expect(traceBlocks([])).toEqual([]);
  });

  it('ignores a tool call of a search it never saw start', () => {
    expect(
      traceBlocks([{ at, spent: 0, kind: 'tool', delegate: 9, name: 'web_search', query: 'x', found: [] }]),
    ).toEqual([]);
  });
});

describe('foundText', () => {
  it('says what a call found, by tool', () => {
    expect(foundText('web_search', ['w1', 'w2'])).toBe('2 web results');
    expect(foundText('web_search', ['w1'])).toBe('1 web result');
    expect(foundText('read_item', ['n1'])).toBe('1 text read');
    expect(TOOL_LABEL.read_item).toBe('text of');
    expect(foundText('search_items', ['n1', 't2', 'p3'])).toBe('3 of our items');
    expect(foundText('search_items', [])).toBe('0 of our items');
  });
});

describe('spentSoFar', () => {
  it('is the later of what the row says and what the last event says', () => {
    expect(spentSoFar(steps, 0.02)).toBe(0.03);
    expect(spentSoFar([], 0)).toBe(0);
    expect(spentSoFar([], 0.05)).toBe(0.05);
  });
});

type ToolStep = Extract<ResearchStep, { kind: 'tool' }>;
const model = (over: Partial<Extract<ResearchStep, { kind: 'model' }>> = {}): ResearchStep => ({
  at,
  spent: 0.01,
  kind: 'model',
  role: 'searcher',
  model: 'deepseek/deepseek-v4-flash',
  ms: 2100,
  inputTokens: 1800,
  outputTokens: 90,
  costUsd: 0.0004,
  toolCalls: 1,
  ...over,
});
const items = {
  kind: 'items',
  window: 7,
  terms: ['metr', 'report'],
  embedMs: 120,
  vector: { ms: 90, candidates: 60, best: 0.812, worst: 0.52 },
  words: { ms: 70, candidates: 12 },
  merge: { bar: 0.51, kept: 14 },
  collapse: { before: 14, after: 12 },
  returned: 10,
  items: [{ key: 'n1', similarity: 0.81, via: 'both', copies: 1 }],
} satisfies NonNullable<ToolStep['detail']>;

describe('traceBlocks with the internals', () => {
  it('puts a searcher’s model turns and its tool details under its search, and the main model’s turns in the order they came', () => {
    const blocks = traceBlocks([
      model({ role: 'orchestrator', model: 'openai/gpt-6-sol', toolCalls: 2 }),
      { at, spent: 0.01, kind: 'plan', text: 'Find it.' },
      { at, spent: 0.01, kind: 'delegate', id: 1, question: 'Who?' },
      model({ delegate: 1 }),
      {
        at,
        spent: 0.02,
        kind: 'tool',
        delegate: 1,
        name: 'search_items',
        query: 'metr',
        found: ['n1'],
        ms: 340,
        detail: items,
      },
      model({ delegate: 1, toolCalls: 0 }),
    ]);
    expect(blocks.map((b) => b.type)).toEqual(['model', 'plan', 'search']);
    const search = blocks[2] as SearchView;
    expect(search.models.map((m) => m.toolCalls)).toEqual([1, 0]);
    expect(search.tools[0]).toMatchObject({ ms: 340, detail: { kind: 'items', returned: 10 } });
  });

  it('a run made before the details were recorded still reads (no model turns, no detail)', () => {
    const [search] = traceBlocks([
      { at, spent: 0, kind: 'delegate', id: 1, question: 'Who?' },
      { at, spent: 0, kind: 'tool', delegate: 1, name: 'web_search', query: 'x', found: [] },
    ]) as SearchView[];
    expect(search!.models).toEqual([]);
    expect(search!.tools[0]!.detail).toBeUndefined();
  });
});

describe('what the internals say', () => {
  it('times: milliseconds under a second, seconds with one decimal above', () => {
    expect([seconds(340), seconds(999), seconds(1000), seconds(4200)]).toEqual(['340 ms', '999 ms', '1.0 s', '4.2 s']);
  });

  it('a model turn in one line, with who, the model, the time, the tokens, the cost and the tools', () => {
    expect(
      modelLine({
        role: 'searcher',
        model: 'deepseek/deepseek-v4-flash',
        ms: 2100,
        inputTokens: 1800,
        outputTokens: 90,
        costUsd: 0.0004,
        toolCalls: 1,
      }),
    ).toBe('searcher (deepseek/deepseek-v4-flash) · 2.1 s · 1,800 tokens in, 90 out · $0.0004 · asked for 1 tool');
    expect(
      modelLine({ role: 'orchestrator', ms: 800, inputTokens: 5, outputTokens: 6, costUsd: 0, toolCalls: 0 }),
    ).toBe('main model · 800 ms · 5 tokens in, 6 out · $0.0000 · wrote words');
  });

  it('a search_items call stage by stage', () => {
    expect(detailLines(items)).toEqual([
      'the query turned into a vector: 120 ms',
      'by meaning: the 60 nearest, similarity 0.81 down to 0.52 (90 ms)',
      'by words (metr, report): 12 matches (70 ms)',
      'merged: similarity bar 0.51, 14 passed, copies of one headline merged 14 → 12; 10 returned',
    ]);
  });

  it('says plainly when nothing was found, and when the description had no usable word', () => {
    const lines = detailLines({
      ...items,
      terms: [],
      vector: { ms: 5, candidates: 0, best: null, worst: null },
      words: { ms: 1, candidates: 0 },
      collapse: { before: 0, after: 0 },
      merge: { bar: 0.35, kept: 0 },
      returned: 0,
      items: [],
    });
    expect(lines[1]).toBe('by meaning: nothing in the last 7 days (5 ms)');
    expect(lines[2]).toBe('by words (no usable word): 0 matches (1 ms)');
    expect(lines[3]).toBe('merged: similarity bar 0.35, 0 passed; 0 returned');
  });

  it('a web search: the number of results, the time and where they came from', () => {
    expect(
      detailLines({
        kind: 'web',
        ms: 410,
        results: [
          { key: 'w1', host: 'reuters.com' },
          { key: 'w2', host: 'reuters.com' },
          { key: 'w3', host: 'metr.org' },
        ],
      }),
    ).toEqual(['Brave: 3 results in 410 ms, from reuters.com, metr.org']);
  });
});

describe('the discussion tools', () => {
  it('say what they found in words and have a label', () => {
    expect(foundText('search_discussions', ['d1', 'd2'])).toBe('2 posts');
    expect(foundText('search_discussions', ['d1'])).toBe('1 post');
    expect(foundText('read_thread', ['d1', 'd2', 'd3'])).toBe('3 posts read');
    expect(TOOL_LABEL.search_discussions).toBe('discussions');
    expect(TOOL_LABEL.read_thread).toBe('thread');
  });

  it('show the words, the matches of each source and the replies read', () => {
    expect(
      detailLines({
        kind: 'talk',
        ms: 40,
        terms: ['metr', 'report'],
        candidates: { reddit: 12, twitter: 3, '4chan': 0 },
        returned: 5,
        results: [{ key: 'd1', source: 'r/singularity' }],
      }),
    ).toEqual([
      'by words (metr, report) in posts: reddit 12, twitter 3, 4chan 0 matches (40 ms)',
      'kept the ones with enough of the words: 5 returned',
    ]);
    expect(detailLines({ kind: 'thread', ms: 1500, source: 'r/singularity', entries: 1 })).toEqual([
      'r/singularity: 1 reply read (1.5 s)',
    ]);
  });
});

// A session after round 2: L1 and L2 from round 1 (decided), L3 and L4 from round 2 (to decide).
const lead = (id: string, round: number, suggestion: 'follow' | 'skip', keys: string[] = []) => ({
  id,
  round,
  delegate: 1,
  text: `Lead ${id}`,
  keys,
  suggestion,
  why: '',
});
const session = (over: Partial<ResearchSession> = {}): ResearchSession => ({
  draft: null,
  checks: [],
  starred: [],
  maxRounds: 5,
  leads: [
    lead('L1', 1, 'follow'),
    lead('L2', 1, 'skip'),
    lead('L3', 2, 'follow', ['d2', 'n12', 'w1']),
    lead('L4', 2, 'skip'),
  ],
  choices: {},
  commands: [],
  evidence: {
    items: [
      {
        key: 'n12',
        kind: 'news_article',
        source: 'rss:theverge-ai',
        title: 'T',
        summary: 'S',
        url: null,
        discussionUrl: null,
        publishedAt: at,
        lang: 'en',
        similarity: 0.7,
        copies: 1,
        cited: false,
      },
    ],
    web: [{ key: 'w1', title: 'METR', url: 'https://www.metr.org/time-horizons/', description: 'D', cited: false }],
    talk: [
      {
        key: 'd2',
        kind: 'reddit_comment',
        source: 'r/singularity',
        author: 'someone',
        title: null,
        text: 'They changed it',
        url: null,
        publishedAt: at,
        cited: false,
      },
    ],
  },
  canContinue: true,
  waitingSince: at,
  closesAt: '2026-11-20T08:00:00.000Z',
  mayAct: true,
  ...over,
});
const run = { round: 2 };

describe('a session that waits', () => {
  it('has the leads of the last round to decide, and the earlier ones apart', () => {
    expect(openLeads(run, session()).map((l) => l.id)).toEqual(['L3', 'L4']);
    expect(earlierLeads(run, session()).map((l) => l.id)).toEqual(['L1', 'L2']);
  });

  it('follows what the person chose, and follows a lead left alone', () => {
    const s = session({ choices: { L3: 'drop' } });
    expect(choiceOf(s, 'L3')).toBe('drop');
    expect(choiceOf(s, 'L4')).toBe('follow');
    expect(willFollow(s, s.leads[2]!)).toBe(false); // dropped, though the agent would have followed
    expect(willFollow(s, s.leads[3]!)).toBe(true); // left alone, so followed, though the agent suggested skipping
    expect(willFollow(session({ choices: { L4: 'agent' } }), s.leads[3]!)).toBe(false); // the older choice: the agent's suggestion
  });

  it('lists in the rail what the next round will do, and who decided each', () => {
    expect(roundList(run, session({ choices: { L3: 'drop' } }))).toEqual([
      { lead: 'L3', verb: 'Drop', text: 'Lead L3', by: 'you' },
      { lead: 'L4', verb: 'Follow', text: 'Lead L4', by: 'agent' },
    ]);
    expect(roundList(run, session({ choices: { L4: 'follow' } })).map((l) => [l.verb, l.by])).toEqual([
      ['Follow', 'agent'],
      ['Follow', 'you'],
    ]);
  });

  it('says where a lead came from, and that a discussion was never reviewed', () => {
    const s = session();
    expect(leadSources(s, s.leads[2]!)).toEqual([
      { key: 'd2', label: 'Reddit comment, r/singularity' },
      { key: 'n12', label: 'rss:theverge-ai' },
      { key: 'w1', label: 'metr.org' },
    ]);
    expect(leadSources(s, s.leads[3]!)).toEqual([]);
  });

  it('says what came of a lead of an earlier round, from the commands', () => {
    const s = session({
      commands: [
        {
          id: 1,
          kind: 'lead_choice',
          args: { lead: 'L1', choice: 'drop' },
          actor: 'a',
          createdAt: at,
          appliedAt: at,
          error: null,
        },
        {
          id: 2,
          kind: 'lead_choice',
          args: { lead: 'L1', choice: 'follow' },
          actor: 'a',
          createdAt: at,
          appliedAt: at,
          error: null,
        },
        {
          id: 3,
          kind: 'lead_choice',
          args: { lead: 'L2', choice: 'drop' },
          actor: 'a',
          createdAt: at,
          appliedAt: at,
          error: null,
        },
      ],
    });
    expect(leadOutcome(s, s.leads[0]!)).toBe('followed'); // the newest choice wins
    expect(leadOutcome(s, s.leads[1]!)).toBe('dropped by you; the agent does not raise it again');
    expect(leadOutcome(session(), session().leads[1]!)).toBe('followed'); // left alone
  });

  it('warns on the last day before a waiting session is closed, and not before', () => {
    const closes = '2026-11-20T08:00:00.000Z';
    expect(closingNotice(closes, new Date('2026-11-18T08:00:00.000Z'))).toBeNull();
    expect(closingNotice(closes, new Date('2026-11-19T12:00:00.000Z'))).toBe(
      'This session closes 20 Nov. If nothing happens, Sentinel writes the report from what it has.',
    );
    expect(closingNotice(closes, new Date('2026-11-20T09:00:00.000Z'))).toMatch(/about to close/);
    expect(closingNotice(null, new Date())).toBeNull();
  });
});

describe('traceRounds', () => {
  const at = { at: '2026-11-16T10:00:00Z', spent: 0 };
  it('puts each search under the round that started it, and counts the leads', () => {
    const steps = [
      { ...at, kind: 'round', round: 1 },
      { ...at, kind: 'plan', text: 'look at both' },
      { ...at, kind: 'delegate', id: 1, question: 'a' },
      { ...at, kind: 'delegate', id: 2, question: 'b' },
      { ...at, kind: 'leads', round: 1, leads: [{}, {}] },
      { ...at, kind: 'round', round: 2 },
      { ...at, kind: 'delegate', id: 3, question: 'c' },
    ] as unknown as Parameters<typeof traceRounds>[0];
    const r = traceRounds(steps);
    expect(r.map((x) => x.searches.map((s) => s.id))).toEqual([[1, 2], [3]]);
    expect(r.map((x) => x.leads)).toEqual([2, null]);
    expect(r[0]!.plans).toEqual(['look at both']);
  });
  it('treats a trace without round events as one round', () => {
    const steps = [{ ...at, kind: 'delegate', id: 1, question: 'a' }] as unknown as Parameters<typeof traceRounds>[0];
    expect(traceRounds(steps)).toHaveLength(1);
  });
});

describe('the conversation of a run', () => {
  const lead = (over: Partial<ResearchLead>): ResearchLead => ({
    id: 'L1',
    round: 1,
    delegate: 1,
    text: 'Whether the PDF lists indicators.',
    keys: [],
    suggestion: 'follow',
    why: '',
    ...over,
  });
  const round1: ResearchStep[] = [
    { at, spent: 0, kind: 'start', question: 'q', days: 7, capUsd: null },
    { at, spent: 0, kind: 'round', round: 1 },
    { at, spent: 0, kind: 'plan', text: 'I will check the **timeline** [n1] and the attribution.' },
    { at, spent: 0, kind: 'delegate', id: 1, question: 'When?' },
    { at, spent: 0, kind: 'tool', delegate: 1, name: 'web_search', query: 'x', found: ['w1'] },
    { at, spent: 0, kind: 'findings', delegate: 1, text: 'f' },
    { at, spent: 0, kind: 'leads', round: 1, leads: [{ delegate: 1, text: 'a' }] } as unknown as ResearchStep,
    {
      at,
      spent: 0,
      kind: 'interim',
      round: 1,
      text: '## Answer so far\nAbout **700 sites** were hit [n26410941].\n\nSecond paragraph.',
    },
  ];
  const run = (over: Partial<Research>): Research =>
    ({
      question: 'What happened?',
      status: 'waiting',
      steps: round1,
      session: null,
      report: null,
      ...over,
    }) as Research;

  it('shows how the question was read right after it: waiting before round 1, then with what the person replied', () => {
    const reading: ResearchStep = {
      at,
      spent: 0,
      kind: 'reading',
      text: 'Read as the storm in Paraguay.',
      questions: ['Which storm?'],
    };
    const session = (commands: unknown[]) => ({ leads: [], checks: [], commands }) as unknown as Research['session'];
    const before = run({ steps: [round1[0]!, reading], round: 0, mode: 'supervised', session: session([]) });
    expect(isReadingWait(before)).toBe(true);
    expect(threadOf(before)[1]).toEqual({
      kind: 'reading',
      text: 'Read as the storm in Paraguay.',
      questions: ['Which storm?'],
      waiting: true,
      asked: true,
      reply: null,
    });
    const after = run({
      steps: [round1[0]!, reading, ...round1.slice(1)],
      round: 1,
      mode: 'supervised',
      session: session([{ id: 1, kind: 'continue', args: { reply: 'The one of 9 December.' } }]),
    });
    expect(isReadingWait(after)).toBe(false);
    expect(threadOf(after)[1]).toMatchObject({ kind: 'reading', waiting: false, reply: 'The one of 9 December.' });
    expect(threadOf(after)[2]).toMatchObject({ kind: 'round', round: 1 });
    // An automatic run asked nobody.
    expect(threadOf(run({ steps: [round1[0]!, reading], status: 'working', mode: 'auto' }))[1]).toMatchObject({
      asked: false,
      waiting: false,
    });
  });

  it('starts with the question, then a message per round with its plan, searches and the whole report so far', () => {
    const t = threadOf(run({}));
    expect(t[0]).toEqual({ kind: 'question', text: 'What happened?' });
    expect(t[1]).toMatchObject({
      kind: 'round',
      round: 1,
      running: false,
      plan: 'I will check the timeline and the attribution.',
      searches: 1,
      calls: 1,
      text: 'About **700 sites** were hit [n26410941].\n\nSecond paragraph.', // the heading is taken off, the rest is whole
    });
  });

  it('puts the leads the agents raised in the round, and the ones the person added after it as their own messages', () => {
    const session = {
      leads: [lead({}), lead({ id: 'L2', manual: true, text: 'Look at Belgium.' })],
    } as unknown as ResearchSession;
    const t = threadOf(run({ session }));
    expect(t.map((m) => m.kind)).toEqual(['question', 'round', 'lead']);
    expect((t[1] as { leads: ResearchLead[] }).leads.map((l) => l.id)).toEqual(['L1']);
    expect(t[2]).toMatchObject({ kind: 'lead', lead: { id: 'L2' } });
  });

  it('shows the agents the person sent out (checks with a question and no lead) after the rounds and before the questions; a check of a lead is not one of them', () => {
    const check = (id: number, lead: string | null) =>
      ({ id, lead, question: lead ? null : `Find out ${id}`, status: 'done', decision: null, usedAs: null }) as never;
    const t = threadOf(
      run({
        session: { leads: [], checks: [check(1, 'L1'), check(2, null), check(3, null)] } as unknown as ResearchSession,
        questions: [{ id: 1, question: 'Why?', status: 'done', answer: 'Because.', removed: 0 } as never],
      }),
    );
    expect(t.map((m) => m.kind)).toEqual(['question', 'round', 'sent', 'sent', 'qa']);
    expect(t.filter((m) => m.kind === 'sent').map((m) => (m as { check: { id: number } }).check.id)).toEqual([2, 3]);
  });

  it('puts the questions the person asked after the rest, in the order asked, with their answers; a run with no questions field still reads', () => {
    const q = (id: number, status: 'done' | 'queued') =>
      ({
        id,
        question: `Question ${id}?`,
        status,
        answer: status === 'done' ? 'An answer [n1].' : null,
        removed: 0,
      }) as never;
    const t = threadOf(
      run({ status: 'done', report: { text: 'It was big.' } as never, questions: [q(1, 'done'), q(2, 'queued')] }),
    );
    expect(t.map((m) => m.kind)).toEqual(['question', 'round', 'report', 'qa', 'qa']);
    expect(t.slice(3).map((m) => (m as { question: { id: number } }).question.id)).toEqual([1, 2]);
    expect(threadOf(run({})).some((m) => m.kind === 'qa')).toBe(false); // (no `questions` on this fixture)
  });

  it('says the last round is running while the agent works on it, and ends with the report when there is one', () => {
    const working = run({ status: 'working', steps: round1.filter((s) => s.kind !== 'leads' && s.kind !== 'interim') });
    expect((threadOf(working)[1] as { running: boolean }).running).toBe(true);
    const done = run({ status: 'done', report: { text: '## Answer\n\nIt was **big** [w1].' } as Research['report'] });
    expect(threadOf(done).at(-1)).toEqual({ kind: 'report', text: 'It was big.' });
  });

  it('finds the first paragraph after a heading, skipping lists', () => {
    expect(firstParagraph('## Answer\n- a\n\nThe answer [n1].\n\nMore.')).toBe('The answer.');
    expect(firstParagraph('## Answer\n')).toBeNull();
  });
});

describe('reportMarkdown', () => {
  const item = (key: string, over: Record<string, unknown> = {}) => ({
    key,
    kind: 'news_article',
    source: 'Reuters',
    title: `Title of ${key}`,
    summary: 'A summary.',
    url: `https://example.org/${key}`,
    discussionUrl: null,
    publishedAt: '2026-11-10T08:00:00.000Z',
    lang: 'en',
    similarity: null,
    copies: 1,
    cited: true,
    ...over,
  });
  const done = (over: Record<string, unknown> = {}, report: Record<string, unknown> = {}) =>
    ({
      id: 7,
      createdAt: '2026-11-12T09:00:00.000Z',
      question: '  What happened to Binance?  ',
      days: 7,
      partial: false,
      createdByName: 'Ana Ruiz',
      report: {
        text: '## Answer\nIt lost money [n12][w3]. A person said more [d4]. Again [n12].',
        items: [item('n12'), item('n99', { cited: false })],
        web: [{ key: 'w3', title: 'Statement', url: 'https://justice.gov/1', description: 'D', cited: true }],
        talk: [
          {
            key: 'd4',
            kind: 'reddit_post',
            source: 'r/crypto',
            author: 'someone',
            title: null,
            text: 'it was an inside job',
            url: 'https://reddit.com/x',
            publishedAt: '2026-11-09T08:00:00.000Z',
            cited: true,
          },
        ],
        removed: 0,
        ...report,
      },
      ...over,
    }) as unknown as Research;

  it('has the question, the report with its citations renumbered as the page shows them, and the sources it cites in that order', () => {
    const md = reportMarkdown(done())!;
    expect(md.startsWith('# What happened to Binance?\n')).toBe(true);
    expect(md).toContain('*Research 7, 2026-11-12, asked by Ana Ruiz.');
    expect(md).toContain('It lost money [1][2]. A person said more [3]. Again [1].');
    expect(md).not.toMatch(/\[[ncptxwd]\d+\]/);
    const sources = md.slice(md.indexOf('## Sources'));
    expect(sources).toContain('1. Title of n12 — Reuters, 2026-11-10 — https://example.org/n12');
    expect(sources).toContain('2. Statement (a web page; only its description was read) — https://justice.gov/1');
    expect(sources).toContain(
      '3. What a person wrote, not a fact: r/crypto, someone, 2026-11-09 — “it was an inside job” — https://reddit.com/x',
    );
    expect(sources).not.toContain('n99'); // an item the report did not cite is not a source of it
  });

  it('says when the report is partial, leaves out the author of a run that has none, and always ends with the caution', () => {
    const md = reportMarkdown(done({ partial: true, createdByName: null }))!;
    expect(md).toContain('This report is partial');
    expect(md).not.toContain('asked by');
    expect(md.trimEnd().endsWith('check what matters.*')).toBe(true);
  });

  it('works on a run made before discussions existed, and on a report with no citations', () => {
    const md = reportMarkdown(done({}, { text: '## Answer\nNothing found.', talk: undefined, items: [], web: [] }))!;
    expect(md).toContain('Nothing found.');
    expect(md).not.toContain('## Sources');
  });

  it('says when a person edited the report', () => {
    const md = reportMarkdown(done({}, { edited: { at: '2026-11-21T10:00:00.000Z', by: 'Ana Ruiz' } }))!;
    expect(md).toContain('Edited by Ana Ruiz on 2026-11-21.*');
  });

  it('is null while there is no report', () => {
    expect(reportMarkdown(done({ report: null }))).toBeNull();
  });
});
