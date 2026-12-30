// The research routes over HTTP, with a store that only records what it was asked. Who is asking is a header (x-test-user), as in lookups.test.ts.
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import type { Authenticate } from '../../auth/access';
import { Research, ResearchCreated, ResearchList } from '../schemas';
import { noResearch, type ResearchStore } from '../store';

const authenticate: Authenticate = async (h) => {
  const who = h.get('x-test-user');
  if (who === 'admin' || who === 'analyst' || who === 'reader')
    return { email: `${who}@example.org`, name: who, role: who };
  return null;
};

let calls: [string, ...unknown[]][] = [];
let cancelled: Awaited<ReturnType<ResearchStore['cancel']>> = 'cancelled';
let full = false;
let commandResult: Awaited<ReturnType<ResearchStore['command']>> = 'ok';
let starResult: Awaited<ReturnType<ResearchStore['star']>> = 'ok';
let attachResult: Awaited<ReturnType<ResearchStore['addLeadItems']>> = 'ok';
let searchResult: Awaited<ReturnType<ResearchStore['search']>> = { days: 7, items: [], talk: [] };
let addLeadResult: Awaited<ReturnType<ResearchStore['addLead']>> = 'ok';
let askResult: Awaited<ReturnType<ResearchStore['askQuestion']>> = { questionId: 9 };
let useAnswerResult: Awaited<ReturnType<ResearchStore['useAnswer']>> = 'ok';
let checkResult: Awaited<ReturnType<ResearchStore['check']>> = 'ok';
let decideResult: Awaited<ReturnType<ResearchStore['decide']>> = 'ok';
let reportResult: Awaited<ReturnType<ResearchStore['editReport']>> = { removed: 0, misplaced: 0 };
const summary = {
  id: 4,
  createdAt: '2026-11-13T08:00:00.000Z',
  question: 'What is known about the METR report?',
  days: 7,
  capUsd: null,
  mode: 'auto' as const,
  round: 0,
  createdByName: 'analyst',
  status: 'done' as const,
  partial: false,
  costUsd: 0.068,
  error: null,
};
const item = {
  key: 'n1',
  kind: 'news_article' as const,
  source: 'rss:theverge-ai',
  title: 'A report',
  summary: 'It says something.',
  url: 'https://example.org/a',
  discussionUrl: null,
  publishedAt: '2026-11-07T08:00:00.000Z',
  lang: 'en',
  similarity: 0.7,
  copies: 1,
  cited: true,
};
const store: ResearchStore = {
  ...noResearch,
  create: async (q, days, mode, by, document) => (
    calls.push(
      document === undefined ? ['create', q, days, mode, by.email] : ['create', q, days, mode, by.email, document],
    ),
    full ? null : { id: 4 }
  ),
  star: async (id, by, key, starred) => (calls.push(['star', id, by.email, key, starred]), starResult),
  addItems: async (id, by, refs) => (calls.push(['addItems', id, by.email, refs]), attachResult),
  addLeadItems: async (id, by, lead, refs) => (calls.push(['addLeadItems', id, by.email, lead, refs]), attachResult),
  search: async (id, by, body) => (calls.push(['search', id, by.email, body]), searchResult),
  addLead: async (id, by, lead) => (calls.push(['addLead', id, by.email, lead]), addLeadResult),
  editReport: async (id, by, text) => (calls.push(['editReport', id, by.email, text]), reportResult),
  restoreReport: async (id, by) => (calls.push(['restoreReport', id, by.email]), reportResult),
  check: async (id, by, target) => (calls.push(['check', id, by.email, target]), checkResult),
  decide: async (id, by, checkId, decision, as) => (
    calls.push(['decide', id, by.email, checkId, decision, as]),
    decideResult
  ),
  askQuestion: async (id, by, question) => (calls.push(['askQuestion', id, by.email, question]), askResult),
  useAnswer: async (id, by, questionId) => (calls.push(['useAnswer', id, by.email, questionId]), useAnswerResult),
  command: async (id, by, body) => (calls.push(['command', id, by.email, by.admin, body]), commandResult),
  list: async () => [summary],
  get: async (id) =>
    id === 4
      ? {
          ...summary,
          steps: [
            {
              at: '2026-11-13T08:00:00.000Z',
              spent: 0,
              kind: 'start',
              question: summary.question,
              days: 7,
              capUsd: null,
            },
            { at: '2026-11-13T08:00:04.000Z', spent: 0.004, kind: 'plan', text: 'Find the report.' },
            { at: '2026-11-13T08:00:05.000Z', spent: 0.004, kind: 'delegate', id: 1, question: 'Who reported it?' },
            {
              at: '2026-11-13T08:00:09.000Z',
              spent: 0.01,
              kind: 'tool',
              delegate: 1,
              name: 'web_search',
              query: 'metr',
              found: ['w1'],
            },
            {
              at: '2026-11-13T08:00:10.000Z',
              spent: 0.012,
              kind: 'tool',
              delegate: 1,
              name: 'search_items',
              query: 'metr',
              found: ['n1'],
              ms: 340,
              detail: {
                kind: 'items',
                window: 7,
                terms: ['metr'],
                embedMs: 120,
                vector: { ms: 90, candidates: 60, best: 0.81, worst: 0.52 },
                words: { ms: 70, candidates: 12 },
                merge: { bar: 0.51, kept: 14 },
                collapse: { before: 14, after: 12 },
                returned: 1,
                items: [{ key: 'n1', similarity: 0.81, via: 'both', copies: 1 }],
              },
            },
            {
              at: '2026-11-13T08:00:11.000Z',
              spent: 0.014,
              kind: 'model',
              role: 'searcher',
              delegate: 1,
              model: 'deepseek/deepseek-v4-flash',
              ms: 2100,
              inputTokens: 1800,
              outputTokens: 90,
              costUsd: 0.0004,
              toolCalls: 1,
            },
            {
              at: '2026-11-13T08:00:30.000Z',
              spent: 0.02,
              kind: 'findings',
              delegate: 1,
              text: 'It was reported [n1].',
            },
            { at: '2026-11-13T08:00:40.000Z', spent: 0.068, kind: 'report', partial: false, removedCitations: 0 },
          ],
          report: {
            text: '## Answer\nIt was reported [n1][w1].',
            items: [item],
            web: [{ key: 'w1', title: 'METR', url: 'https://metr.org', description: 'The report.', cited: true }],
            removed: 0,
          },
          session: null,
          mayEdit: true,
          questions: [],
        }
      : null,
  cancel: async (id) => (calls.push(['cancel', id]), cancelled),
};

let server: ReturnType<ReturnType<typeof createApp>['listen']>;
let base = '';
beforeAll(async () => {
  server = createApp({ authenticate, research: store }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise((resolve) => server.close(resolve)));
beforeEach(() => {
  calls = [];
  cancelled = 'cancelled';
  full = false;
  addLeadResult = 'ok';
  reportResult = { removed: 0, misplaced: 0 };
  askResult = { questionId: 9 };
  checkResult = 'ok';
  decideResult = 'ok';
  attachResult = 'ok';
  starResult = 'ok';
  searchResult = { days: 7, items: [], talk: [] };
  commandResult = 'ok';
});

async function send(method: string, path: string, body?: unknown, who: string | null = 'analyst') {
  const res = await fetch(base + path, {
    method,
    headers: { ...(body !== undefined && { 'content-type': 'application/json' }), ...(who && { 'x-test-user': who }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

describe('research', () => {
  it('lists the runs and reads one with its trace and its report, for an analyst', async () => {
    expect(ResearchList.parse((await send('GET', '/research')).body).runs).toHaveLength(1);
    const one = await send('GET', '/research/4');
    expect(one.status).toBe(200);
    const run = Research.parse(one.body);
    expect(run.steps.map((s) => s.kind)).toEqual([
      'start',
      'plan',
      'delegate',
      'tool',
      'tool',
      'model',
      'findings',
      'report',
    ]);
    expect(run.report!.web[0]!.cited).toBe(true);
    expect((await send('GET', '/research/99')).status).toBe(404);
    expect((await send('GET', '/research/abc')).status).toBe(400);
  });

  it('is closed to a reader and to a stranger', async () => {
    expect((await send('GET', '/research', undefined, 'reader')).status).toBe(403);
    expect((await send('POST', '/research', { question: 'What is known about METR?' }, 'reader')).status).toBe(403);
    expect((await send('GET', '/research', undefined, null)).status).toBe(401);
  });

  it('starts one, with 7 days when none is given, and no money limit', async () => {
    const r = await send('POST', '/research', { question: '  What is known about the METR report?  ' });
    expect(r.status).toBe(201);
    expect(ResearchCreated.parse(r.body).id).toBe(4);
    expect(calls).toEqual([['create', 'What is known about the METR report?', 7, 'auto', 'analyst@example.org']]);
  });

  it('takes a window from 1 to 30 days, and no money limit: a cap in the body is refused as any field it does not know', async () => {
    expect((await send('POST', '/research', { question: 'What is known about METR?', days: 30 })).status).toBe(201);
    expect((await send('POST', '/research', { question: 'What is known about METR?', days: 31 })).status).toBe(400);
    expect((await send('POST', '/research', { question: 'What is known about METR?', capUsd: 0.5 })).status).toBe(400);
  });

  it('refuses a question that is too short or too long, and fields it does not know', async () => {
    expect((await send('POST', '/research', { question: 'METR' })).status).toBe(400);
    expect((await send('POST', '/research', { question: 'x'.repeat(1001) })).status).toBe(400);
    expect((await send('POST', '/research', { question: 'What is known about METR?', model: 'x' })).status).toBe(400);
    expect(calls).toEqual([]);
  });

  it('says 429 when too many runs are already waiting or working', async () => {
    full = true;
    const r = await send('POST', '/research', { question: 'What is known about METR?' });
    expect(r.status).toBe(429);
    expect(r.body.error).toMatch(/already waiting or working/);
  });

  it('cancels one, and says when it is already finished or unknown', async () => {
    expect((await send('DELETE', '/research/4')).body).toEqual({ id: 4, status: 'cancelled' });
    cancelled = 'finished';
    expect((await send('DELETE', '/research/4')).status).toBe(409);
    cancelled = 'unknown';
    expect((await send('DELETE', '/research/4')).status).toBe(404);
  });

  it('starts a supervised one when asked, and takes only the two modes', async () => {
    expect(
      (await send('POST', '/research', { question: 'What is known about METR?', mode: 'supervised' })).status,
    ).toBe(201);
    expect(calls).toEqual([['create', 'What is known about METR?', 7, 'supervised', 'analyst@example.org']]);
    expect((await send('POST', '/research', { question: 'What is known about METR?', mode: 'robot' })).status).toBe(
      400,
    );
  });
});

describe('research commands', () => {
  it('passes a command on with who sent it, and says it is accepted', async () => {
    const r = await send('POST', '/research/4/commands', { kind: 'lead_choice', lead: 'L1', choice: 'follow' });
    expect(r.status).toBe(201);
    expect(r.body).toEqual({ id: 4, accepted: 'lead_choice' });
    expect((await send('POST', '/research/4/commands', { kind: 'continue' })).status).toBe(201);
    expect((await send('POST', '/research/4/commands', { kind: 'write_report' }, 'admin')).status).toBe(201);
    expect(calls).toEqual([
      ['command', 4, 'analyst@example.org', false, { kind: 'lead_choice', lead: 'L1', choice: 'follow' }],
      ['command', 4, 'analyst@example.org', false, { kind: 'continue' }],
      ['command', 4, 'admin@example.org', true, { kind: 'write_report' }],
    ]);
  });

  it('passes on what the person replied about how the question was read', async () => {
    const r = await send('POST', '/research/4/commands', { kind: 'continue', reply: ' The storm in Paraguay. ' });
    expect(r.status).toBe(201);
    expect(calls).toEqual([
      ['command', 4, 'analyst@example.org', false, { kind: 'continue', reply: 'The storm in Paraguay.' }],
    ]);
  });

  it('refuses what is not a command, a choice that is not one of three, and a reader', async () => {
    expect((await send('POST', '/research/4/commands', { kind: 'delete_everything' })).status).toBe(400);
    expect(
      (await send('POST', '/research/4/commands', { kind: 'lead_choice', lead: 'L1', choice: 'maybe' })).status,
    ).toBe(400);
    expect((await send('POST', '/research/4/commands', { kind: 'continue', extra: 1 })).status).toBe(400);
    expect((await send('POST', '/research/4/commands', { kind: 'continue', reply: 'x'.repeat(1_001) })).status).toBe(
      400,
    );
    expect((await send('POST', '/research/abc/commands', { kind: 'continue' })).status).toBe(400);
    expect((await send('POST', '/research/4/commands', { kind: 'continue' }, 'reader')).status).toBe(403);
    expect(calls).toEqual([]);
  });

  it('turns what the store says into a status: unknown 404, someone else’s 403, not waiting or a lead already decided 409', async () => {
    const body = { kind: 'continue' };
    commandResult = 'unknown';
    expect((await send('POST', '/research/4/commands', body)).status).toBe(404);
    commandResult = 'forbidden';
    expect((await send('POST', '/research/4/commands', body)).status).toBe(403);
    commandResult = 'not_waiting';
    expect((await send('POST', '/research/4/commands', body)).status).toBe(409);
    commandResult = 'bad_lead';
    expect((await send('POST', '/research/4/commands', body)).status).toBe(409);
    commandResult = 'cannot_continue';
    const r = await send('POST', '/research/4/commands', body);
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/write the report/);
  });
});

describe('research leads added by hand', () => {
  it('passes the lead on with who sent it', async () => {
    const lead = {
      text: 'Did the lab change the test?',
      matters: 'It would change the number',
      howToCheck: 'Compare the two reports',
    };
    expect((await send('POST', '/research/4/leads', lead)).status).toBe(201);
    expect(calls).toEqual([['addLead', 4, 'analyst@example.org', lead]]);
  });

  it('refuses a lead that is too short, fields it does not know, and a reader', async () => {
    expect((await send('POST', '/research/4/leads', { text: 'no' })).status).toBe(400);
    expect((await send('POST', '/research/4/leads', { text: 'A real lead here', extra: 1 })).status).toBe(400);
    expect((await send('POST', '/research/4/leads', { text: 'A real lead here' }, 'reader')).status).toBe(403);
    expect(calls).toEqual([]);
  });

  it('turns what the store says into a status', async () => {
    const body = { text: 'A real lead here' };
    addLeadResult = 'forbidden';
    expect((await send('POST', '/research/4/leads', body)).status).toBe(403);
    addLeadResult = 'not_waiting';
    expect((await send('POST', '/research/4/leads', body)).status).toBe(409);
    addLeadResult = 'busy';
    expect((await send('POST', '/research/4/leads', body)).status).toBe(409);
    addLeadResult = 'unknown';
    expect((await send('POST', '/research/4/leads', body)).status).toBe(404);
  });
});

describe('research searches by hand', () => {
  it('searches and returns what the store found', async () => {
    const r = await send('POST', '/research/4/searches', { query: 'METR report', source: 'items' });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ days: 7, items: [], talk: [] });
    expect(calls).toEqual([
      ['search', 4, 'analyst@example.org', { query: 'METR report', source: 'items', mode: 'both' }],
    ]);
  });

  it('refuses a short query, another source, fields it does not know and a reader', async () => {
    expect((await send('POST', '/research/4/searches', { query: 'no', source: 'items' })).status).toBe(400);
    expect((await send('POST', '/research/4/searches', { query: 'METR report', source: 'web' })).status).toBe(400);
    expect((await send('POST', '/research/4/searches', { query: 'METR report', source: 'items', x: 1 })).status).toBe(
      400,
    );
    expect(
      (await send('POST', '/research/4/searches', { query: 'METR report', source: 'items' }, 'reader')).status,
    ).toBe(403);
    expect(calls).toEqual([]);
  });

  it('says 409 when the session is not waiting', async () => {
    searchResult = 'not_waiting';
    expect((await send('POST', '/research/4/searches', { query: 'METR report', source: 'items' })).status).toBe(409);
  });

  it('attaches results to a lead, and says when one is not from the latest search', async () => {
    expect((await send('POST', '/research/4/leads/L1/items', { refs: ['n2'] })).status).toBe(201);
    expect(calls).toEqual([['addLeadItems', 4, 'analyst@example.org', 'L1', ['n2']]]);
    attachResult = 'bad_ref';
    const r = await send('POST', '/research/4/leads/L1/items', { refs: ['n9'] });
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/latest search/);
    expect((await send('POST', '/research/4/leads/L1/items', { refs: [] })).status).toBe(400);
  });

  it('brings results into the evidence, and refuses an empty list', async () => {
    expect((await send('POST', '/research/4/items', { refs: ['n2', 'reddit_post:8'] })).status).toBe(201);
    expect(calls).toEqual([['addItems', 4, 'analyst@example.org', ['n2', 'reddit_post:8']]]);
    attachResult = 'bad_ref';
    expect((await send('POST', '/research/4/items', { refs: ['n9'] })).status).toBe(409);
    expect((await send('POST', '/research/4/items', { refs: [] })).status).toBe(400);
  });

  it('searches by meaning and words unless told otherwise, and takes the two other ways', async () => {
    await send('POST', '/research/4/searches', { query: 'METR report', source: 'items' });
    await send('POST', '/research/4/searches', { query: 'METR report', source: 'items', mode: 'words' });
    expect(
      (await send('POST', '/research/4/searches', { query: 'METR report', source: 'items', mode: 'x' })).status,
    ).toBe(400);
    expect(calls.map((c) => (c[3] as { mode: string }).mode)).toEqual(['both', 'words']);
  });

  it("takes a wider window between 1 and 90 days, and leaves it out when the session's own is meant", async () => {
    await send('POST', '/research/4/searches', { query: 'METR report', source: 'items', days: 30 });
    await send('POST', '/research/4/searches', { query: 'METR report', source: 'items' });
    expect(calls.map((c) => (c[3] as { days?: number }).days)).toEqual([30, undefined]);
    for (const days of [0, 91, 7.5, '30'])
      expect((await send('POST', '/research/4/searches', { query: 'METR report', source: 'items', days })).status).toBe(
        400,
      );
  });
});

describe('research stars', () => {
  it('stars and unstars a source, and says when the session has no such source', async () => {
    expect((await send('POST', '/research/4/stars', { key: 'n2', starred: true })).status).toBe(201);
    expect((await send('POST', '/research/4/stars', { key: 'n2', starred: false })).status).toBe(201);
    expect(calls).toEqual([
      ['star', 4, 'analyst@example.org', 'n2', true],
      ['star', 4, 'analyst@example.org', 'n2', false],
    ]);
    starResult = 'bad_ref';
    expect((await send('POST', '/research/4/stars', { key: 'n9', starred: true })).status).toBe(409);
  });

  it('refuses a body that is not a key and a yes or no, and a reader', async () => {
    expect((await send('POST', '/research/4/stars', { key: 'n2' })).status).toBe(400);
    expect((await send('POST', '/research/4/stars', { key: 'n2', starred: 'yes' })).status).toBe(400);
    expect((await send('POST', '/research/4/stars', { key: 'n2', starred: true }, 'reader')).status).toBe(403);
  });
});

describe('research report edited by a person', () => {
  const text = '## Answer\nIt happened [n1]. This is my edit of the report.';

  it('passes the text on with who sent it, and answers with what the check took out', async () => {
    reportResult = { removed: 2, misplaced: 1 };
    const r = await send('PUT', '/research/4/report', { text });
    expect(r).toEqual({ status: 200, body: { id: 4, removed: 2, misplaced: 1 } });
    expect(calls).toEqual([['editReport', 4, 'analyst@example.org', text]]);
  });

  it('restores the model’s text', async () => {
    expect((await send('POST', '/research/4/report/restore')).status).toBe(200);
    expect(calls).toEqual([['restoreReport', 4, 'analyst@example.org']]);
  });

  it('refuses a text that is too short or too long, a field it does not know, a bad id and a reader, without asking the store', async () => {
    expect((await send('PUT', '/research/4/report', { text: 'too short' })).status).toBe(400);
    expect((await send('PUT', '/research/4/report', { text: 'x'.repeat(20_001) })).status).toBe(400);
    expect((await send('PUT', '/research/4/report', { text, extra: 1 })).status).toBe(400);
    expect((await send('PUT', '/research/abc/report', { text })).status).toBe(400);
    expect((await send('PUT', '/research/4/report', { text }, 'reader')).status).toBe(403);
    expect(calls).toEqual([]);
  });

  it('turns what the store says into a status', async () => {
    const answers: [Awaited<ReturnType<ResearchStore['editReport']>>, number][] = [
      ['unknown', 404],
      ['forbidden', 403],
      ['not_done', 409],
      ['unchanged', 409],
      ['no_original', 409],
      ['busy', 409],
    ];
    for (const [r, status] of answers) {
      reportResult = r;
      expect((await send('PUT', '/research/4/report', { text })).status).toBe(status);
    }
  });
});

describe('research questions about a run', () => {
  const question = 'Which of these claims has only one source?';

  it('passes the question on with who asked it, and answers with the question’s id', async () => {
    const r = await send('POST', '/research/4/questions', { question });
    expect(r).toEqual({ status: 201, body: { id: 4, questionId: 9 } });
    expect(calls).toEqual([['askQuestion', 4, 'analyst@example.org', question]]);
  });

  it('refuses a question that is too short or too long, a field it does not know, a bad id and a reader, without asking the store', async () => {
    expect((await send('POST', '/research/4/questions', { question: 'why' })).status).toBe(400);
    expect((await send('POST', '/research/4/questions', { question: 'x'.repeat(501) })).status).toBe(400);
    expect((await send('POST', '/research/4/questions', { question, extra: 1 })).status).toBe(400);
    expect((await send('POST', '/research/abc/questions', { question })).status).toBe(400);
    expect((await send('POST', '/research/4/questions', { question }, 'reader')).status).toBe(403);
    expect(calls).toEqual([]);
  });

  it('turns what the store says into a status', async () => {
    const answers: [Awaited<ReturnType<ResearchStore['askQuestion']>>, number][] = [
      ['unknown', 404],
      ['forbidden', 403],
      ['not_askable', 409],
      ['too_many', 409],
      ['busy', 409],
    ];
    for (const [r, status] of answers) {
      askResult = r;
      expect((await send('POST', '/research/4/questions', { question })).status).toBe(status);
    }
  });
});

describe('a document to start from, and the draft', () => {
  it('passes the document on with the question; one that is too long is refused', async () => {
    const question = 'Is this text about METR right?';
    const r = await send('POST', '/research', {
      question,
      mode: 'supervised',
      document: '  METR changed its tasks.  ',
    });
    expect(r.status).toBe(201);
    expect(calls).toEqual([['create', question, 7, 'supervised', 'analyst@example.org', 'METR changed its tasks.']]);
    expect((await send('POST', '/research', { question, document: 'x'.repeat(20_001) })).status).toBe(400);
  });

  it('takes a saved draft as a command', async () => {
    expect((await send('POST', '/research/4/commands', { kind: 'draft', text: 'My own text.' })).status).toBe(201);
    expect((await send('POST', '/research/4/commands', { kind: 'draft' })).status).toBe(400);
    expect(calls.at(-1)).toMatchObject([
      'command',
      4,
      'analyst@example.org',
      false,
      { kind: 'draft', text: 'My own text.' },
    ]);
  });
});

describe('giving an answer to the main agent', () => {
  it('passes the question’s id on with who asked, and turns what the store says into a status', async () => {
    useAnswerResult = 'ok';
    expect((await send('POST', '/research/4/questions/9/use', {})).status).toBe(201);
    expect(calls).toEqual([['useAnswer', 4, 'analyst@example.org', 9]]);
    const answers: [Awaited<ReturnType<ResearchStore['useAnswer']>>, number][] = [
      ['unknown', 404],
      ['no_question', 404],
      ['forbidden', 403],
      ['not_waiting', 409],
      ['not_ready', 409],
      ['busy', 409],
    ];
    for (const [r, status] of answers) {
      useAnswerResult = r;
      expect((await send('POST', '/research/4/questions/9/use', {})).status).toBe(status);
    }
    useAnswerResult = 'ok';
  });

  it('refuses a bad id and a reader without asking the store', async () => {
    expect((await send('POST', '/research/4/questions/abc/use', {})).status).toBe(400);
    expect((await send('POST', '/research/4/questions/9/use', {}, 'reader')).status).toBe(403);
    expect(calls).toEqual([]);
  });
});

describe('research checks and agents sent out', () => {
  it('checks a lead, or sends an agent with a question written by the person', async () => {
    expect((await send('POST', '/research/4/checks', { lead: 'L2' })).status).toBe(201);
    expect((await send('POST', '/research/4/checks', { question: 'Who funds METR?' })).status).toBe(201);
    expect(calls).toEqual([
      ['check', 4, 'analyst@example.org', 'L2'],
      ['check', 4, 'analyst@example.org', { question: 'Who funds METR?' }],
    ]);
  });

  it('refuses a body with both, neither, a question that is too short or too long, and a reader', async () => {
    expect((await send('POST', '/research/4/checks', { lead: 'L2', question: 'Who funds METR?' })).status).toBe(400);
    expect((await send('POST', '/research/4/checks', {})).status).toBe(400);
    expect((await send('POST', '/research/4/checks', { question: 'why' })).status).toBe(400);
    expect((await send('POST', '/research/4/checks', { question: 'x'.repeat(501) })).status).toBe(400);
    expect((await send('POST', '/research/4/checks', { question: 'Who funds METR?' }, 'reader')).status).toBe(403);
    expect(calls).toEqual([]);
  });

  it('uses a check the way the person says, and defaults to giving it to the main agent', async () => {
    expect((await send('POST', '/research/4/checks/7', { decision: 'use' })).status).toBe(201);
    expect((await send('POST', '/research/4/checks/7', { decision: 'use', as: 'leads' })).status).toBe(201);
    expect((await send('POST', '/research/4/checks/7', { decision: 'use', as: 'both' })).status).toBe(201);
    expect((await send('POST', '/research/4/checks/7', { decision: 'discard' })).status).toBe(201);
    expect(calls).toEqual([
      ['decide', 4, 'analyst@example.org', 7, 'use', undefined],
      ['decide', 4, 'analyst@example.org', 7, 'use', 'leads'],
      ['decide', 4, 'analyst@example.org', 7, 'use', 'both'],
      ['decide', 4, 'analyst@example.org', 7, 'discard', undefined],
    ]);
    expect((await send('POST', '/research/4/checks/7', { decision: 'use', as: 'nothing' })).status).toBe(400);
  });

  it('says plainly when a check has no open point to turn into a lead', async () => {
    decideResult = 'no_leads';
    const r = await send('POST', '/research/4/checks/7', { decision: 'use', as: 'leads' });
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/no open point/);
  });
});
