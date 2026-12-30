// Attaching results of an analyst's search by hand to a lead: what joins the session, which key it gets, and what the main model is told.
import { describe, expect, it } from 'vitest';
import type { Talk } from '../lib/find-talk';
import type { Found } from '../lib/lookup';
import type { Lead, SessionState } from '../research/loop';
import { attach, latestDraft, toChoices, useAnswer, type CommandRow } from '../research/session';

const item = (n: number): Found => ({
  key: `n${n}`,
  kind: 'news_article',
  source: 'rss:wired',
  title: `Title ${n}`,
  summary: `Summary ${n}`,
  url: null,
  discussionUrl: null,
  publishedAt: '2026-11-10T00:00:00.000Z',
  lang: 'en',
  similarity: 0.8,
  copies: 1,
});
const post = (n: number): Talk => ({
  id: `reddit_post:${n}`,
  thread: { type: 'reddit', postId: n },
  kind: 'reddit_post',
  source: 'r/cybersecurity',
  author: 'someone',
  title: `Post ${n}`,
  text: `What they wrote ${n}`,
  url: null,
  publishedAt: '2026-11-11T00:00:00.000Z',
  score: null,
});
const lead: Lead = { id: 'L1', round: 1, delegate: 1, text: 'A claim', keys: ['n1'], suggestion: 'follow', why: '' };
const state = (over: Partial<SessionState> = {}): SessionState => ({
  version: 1,
  round: 1,
  delegations: 1,
  leadSeq: 1,
  messages: [],
  evidence: { items: [item(1)], web: [], talk: [{ ...post(7), key: 'd1' }] },
  leads: [lead],
  found: { items: [item(1), item(2)], talk: [post(7), post(8)] },
  ...over,
});

describe('latestDraft', () => {
  const draft = (id: number, text: unknown): CommandRow => ({
    id,
    kind: 'draft',
    args: { text },
    actor: 'ana@example.org',
    createdAt: '2026-12-30T10:00:00.000Z',
    appliedAt: null,
    error: null,
  });

  it('is the newest draft command, applied or not; none, or an emptied one, is no draft', () => {
    expect(latestDraft([])).toBeNull();
    expect(latestDraft([draft(5, 'second'), draft(2, 'first')])).toEqual({ id: 5, text: 'second' });
    expect(latestDraft([draft(2, 'first'), draft(5, '  ')])).toBeNull();
    expect(latestDraft([draft(2, 7)])).toBeNull();
  });
});

describe('useAnswer', () => {
  it('tells the main model the question and its answer, once', () => {
    const before = state();
    const next = useAnswer(before, 3, 'Which claim has one source?', 'The eval claim [n1].');
    expect(next.usedAnswers).toEqual([3]);
    expect(next.messages).toHaveLength(before.messages.length + 1);
    const told = next.messages.at(-1) as { role: string; content: string };
    expect(told.role).toBe('user');
    expect(told.content).toContain('THEIR QUESTION: Which claim has one source?');
    expect(told.content).toContain('The eval claim [n1].');
    expect(told.content).toContain('The answer is not a source');
    expect(useAnswer(next, 3, 'Which claim has one source?', 'The eval claim [n1].')).toBe(next); // given before: nothing changes
  });
});

describe('attach', () => {
  it('adds a new item and a new post to the evidence, lists their keys on the lead and tells the main model', () => {
    const r = attach(state(), 'L1', ['n2', 'reddit_post:8']);
    expect(r.missing).toEqual([]);
    expect(r.keys).toEqual(['n2', 'd2']); // the post gets the next d key
    expect(r.state.evidence.items.map((i) => i.key)).toEqual(['n1', 'n2']);
    expect(r.state.evidence.talk.map((t) => t.key)).toEqual(['d1', 'd2']);
    expect(r.state.leads[0]!.keys).toEqual(['n1', 'n2', 'd2']);
    const told = r.state.messages.at(-1)!.content as string;
    expect(told).toContain('The analyst attached these to the lead "A claim"');
    expect(told).toContain('[n2]');
    expect(told).toContain('[d2]');
    expect(told).toContain('Summary 2');
  });

  it('keeps the key a post already has, and does not repeat what the model has seen', () => {
    const r = attach(state(), 'L1', ['n1', 'reddit_post:7']);
    expect(r.keys).toEqual(['n1', 'd1']);
    expect(r.state.evidence.items).toHaveLength(1);
    expect(r.state.evidence.talk).toHaveLength(1);
    expect(r.state.messages).toEqual([]); // nothing new to tell it
  });

  it('refuses what is not among the latest results, and changes nothing for it', () => {
    const r = attach(state(), 'L1', ['n99', 'n2']);
    expect(r.missing).toEqual(['n99']);
    expect(attach(state({ found: undefined }), 'L1', ['n2']).missing).toEqual(['n2']);
  });

  it('adds to the evidence without a lead, and says so to the main model', () => {
    const r = attach(state(), null, ['n2']);
    expect(r.state.evidence.items.map((i) => i.key)).toEqual(['n1', 'n2']);
    expect(r.state.leads[0]!.keys).toEqual(['n1']); // no lead named: no lead changes
    expect(r.state.messages.at(-1)!.content).toContain('added these to your evidence');
  });

  it('attaches evidence the session already has, by its key, without telling the model again', () => {
    const s = state({
      evidence: {
        items: [item(1), item(5)],
        web: [{ key: 'w1', title: 'T', url: 'https://x.org', description: 'd' }],
        talk: [{ ...post(7), key: 'd1' }],
      },
      found: undefined,
    });
    const r = attach(s, 'L1', ['n5', 'w1', 'd1']);
    expect(r.missing).toEqual([]);
    expect(r.state.leads[0]!.keys).toEqual(['n1', 'n5', 'w1', 'd1']);
    expect(r.state.messages).toEqual([]);
  });

  it('does not change the state it was given', () => {
    const s = state();
    const before = JSON.stringify(s);
    attach(s, 'L1', ['n2']);
    expect(JSON.stringify(s)).toBe(before);
  });
});

describe('the reply to how the question was read', () => {
  const command = (id: number, args: Record<string, unknown>): CommandRow => ({
    id,
    kind: 'continue',
    args,
    actor: 'ana@example.org',
    createdAt: '2026-11-12T00:00:00.000Z',
    appliedAt: null,
    error: null,
  });

  it('travels with the continue that starts the first round, and is absent when the person only confirmed', () => {
    expect(toChoices([command(1, { reply: '  The November one. ' })], [], 0)).toEqual({
      action: 'continue',
      follow: [],
      drop: [],
      agent: [],
      reply: 'The November one.',
    });
    expect(toChoices([command(1, {})], [], 0)).toEqual({ action: 'continue', follow: [], drop: [], agent: [] });
  });
});
