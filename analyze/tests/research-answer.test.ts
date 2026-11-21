// Answering a question about a run: what the model is shown, and what is done with what it says (no network: the turn is scripted).
import { describe, expect, it } from 'vitest';
import { LlmError } from '../lib/llm-error';
import { type AnswerInput, answerQuestion, buildAnswerContext } from '../research/answer';

const item = (key: string, over: Record<string, unknown> = {}) => ({
  key,
  kind: 'news_article',
  source: 'Reuters',
  title: `Title of ${key}`,
  summary: `Summary of ${key}.`,
  url: null,
  discussionUrl: null,
  publishedAt: '2026-11-10T08:00:00.000Z',
  lang: 'en',
  similarity: null,
  copies: 1,
  cited: false,
  ...over,
});

const input = (over: Partial<AnswerInput> = {}): AnswerInput =>
  ({
    question: 'Which claims have only one source?',
    runQuestion: 'What happened to Binance?',
    days: 7,
    today: '2026-11-21',
    text: '## Answer\nIt lost money [n2]. A person said more [d1].',
    sources: {
      items: [
        item('n1', { publishedAt: '2026-11-12T08:00:00.000Z' }),
        item('n2', { cited: true }),
        item('n3', { publishedAt: '2026-11-09T08:00:00.000Z' }),
      ],
      web: [
        {
          key: 'w1',
          title: 'Statement',
          url: 'https://www.justice.gov/1',
          description: 'About the seizure.',
          cited: false,
        },
      ],
      talk: [
        {
          key: 'd1',
          kind: 'reddit_post',
          source: 'r/crypto',
          author: 'someone',
          title: null,
          text: 'it was an inside job',
          url: null,
          publishedAt: '2026-11-09T08:00:00.000Z',
          cited: true,
        },
      ],
    },
    earlier: [],
    ...over,
  }) as AnswerInput;

describe('buildAnswerContext', () => {
  it('has the run’s question, the report, the question now, and each source under its key with what it says', () => {
    const c = buildAnswerContext(input());
    expect(c).toContain('QUESTION THE RUN WAS ASKED: What happened to Binance?');
    expect(c).toContain('THE REPORT:\n## Answer\nIt lost money [n2].');
    expect(c).toContain('THE QUESTION NOW: Which claims have only one source?');
    expect(c).toContain('[n2] news · Reuters · 2026-11-10\nTITLE: Title of n2\nSUMMARY: Summary of n2.');
    expect(c).toContain(
      '[w1] web page · justice.gov\nTITLE: Statement\nDESCRIPTION (not the page): About the seizure.',
    );
    expect(c).toContain(
      '[d1] DISCUSSION, a claim and not a fact · Reddit post · r/crypto · someone · 2026-11-09\nTEXT: it was an inside job',
    );
  });

  it('puts the sources the report cites first, in the order it cites them, then the others newest first', () => {
    const keys = [...buildAnswerContext(input()).matchAll(/^\[([a-z]\d+)\] /gm)].map((m) => m[1]);
    expect(keys).toEqual(['n2', 'd1', 'n1', 'n3', 'w1']); // n1 (12 Nov) before n3 (9 Nov); the page has no date and comes last
  });

  it('says when the run has no report yet, and carries the earlier questions', () => {
    const c = buildAnswerContext(
      input({ text: null, earlier: [{ question: 'Who is the CEO?', answer: 'The sources do not say.' }] }),
    );
    expect(c).toContain('THERE IS NO REPORT YET');
    expect(c).toContain('EARLIER QUESTIONS AND ANSWERS:\nQ: Who is the CEO?\nA: The sources do not say.');
  });

  it('is capped, counts the sources that did not fit, and always keeps the question', () => {
    const many = Array.from({ length: 60 }, (_, i) => item(`n${i + 10}`, { summary: 'x'.repeat(380) }));
    const c = buildAnswerContext(input({ sources: { items: many, web: [], talk: [] } }), 4_000);
    expect(c.length).toBeLessThanOrEqual(4_100);
    expect(c).toMatch(/SOURCES \(\d+ of 60; \d+ more did not fit\)/);
    expect(c.endsWith('THE QUESTION NOW: Which claims have only one source?')).toBe(true);
  });

  it('says so when there are no sources', () => {
    expect(buildAnswerContext(input({ sources: { items: [], web: [], talk: [] } }))).toContain('SOURCES: none.');
  });
});

describe('answerQuestion', () => {
  const turnGiving = (content: string | null) => {
    const seen: { role: string; content: string }[][] = [];
    return { seen, turn: async (m: { role: 'system' | 'user'; content: string }[]) => (seen.push(m), content) };
  };

  it('sends the prompt and the context, and returns the answer', async () => {
    const t = turnGiving('Only n2 says so [n2].');
    const r = await answerQuestion(input(), { prompt: 'PROMPT', turn: t.turn });
    expect(r).toEqual({ answer: 'Only n2 says so [n2].', removed: 0 });
    expect(t.seen[0]![0]).toEqual({ role: 'system', content: 'PROMPT' });
    expect(t.seen[0]![1]!.content).toContain('THE QUESTION NOW');
  });

  it('takes out a citation of something the run never retrieved, and counts it; a discussion may be cited anywhere', async () => {
    const t = turnGiving('A commenter wrote it [d1]. A ghost says more [n99] and [d9].');
    const r = await answerQuestion(input(), { prompt: 'P', turn: t.turn });
    expect(r.answer).toBe('A commenter wrote it [d1]. A ghost says more and.');
    expect(r.removed).toBe(2);
  });

  it('an empty answer is a bad answer, which the worker may try again', async () => {
    for (const empty of [null, '', '  \n']) {
      await expect(answerQuestion(input(), { prompt: 'P', turn: turnGiving(empty).turn })).rejects.toBeInstanceOf(
        LlmError,
      );
    }
  });
});
