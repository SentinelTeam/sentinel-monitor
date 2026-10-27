import { afterEach, describe, expect, it, vi } from 'vitest';
import { creditLeftUsd, creditProblem, messagesFor, say, silenceProblem, WATCH, type Problem } from '../lib/watch';

const HOUR = 3_600_000;
const credit: Problem = { key: 'credit', text: 'credit is gone' };

describe('creditProblem', () => {
  it('is quiet above the warning, warns below it, and says "used up" at about zero', () => {
    expect(creditProblem(WATCH.lowCreditUsd + 1)).toBeNull();
    expect(creditProblem(10)?.text).toMatch(/low: \$10\.00/);
    expect(creditProblem(-0.005396742)?.text).toMatch(/used up \(\$0\.00 left\)/);
  });
});

describe('silenceProblem', () => {
  it('speaks after the limit, not before, and not when the day budget is the reason', () => {
    expect(silenceProblem(WATCH.silenceMinutes - 1, false)).toBeNull();
    expect(silenceProblem(37 * 60, false)?.text).toMatch(/37\.0 h/);
    expect(silenceProblem(37 * 60, true)).toBeNull();
    expect(silenceProblem(null, false)).toBeNull();
  });
});

describe('messagesFor', () => {
  it('says a new problem at once, stays quiet while it stands, repeats after the reminder time, and says when it is gone', () => {
    const first = messagesFor([credit], new Map(), 0);
    expect(first.messages).toHaveLength(1);
    expect(first.messages[0]).toMatch(/credit is gone/);

    const quiet = messagesFor([credit], first.told, HOUR);
    expect(quiet.messages).toEqual([]);

    const again = messagesFor([credit], quiet.told, WATCH.remindMs + 1);
    expect(again.messages[0]).toMatch(/still credit is gone/);

    const gone = messagesFor([], again.told, WATCH.remindMs + 2);
    expect(gone.messages).toEqual([':white_check_mark: OpenRouter credit is fine again']);
    expect(gone.told.size).toBe(0);
  });
});

describe('creditLeftUsd and say', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.OPENROUTER_API_KEY;
    delete process.env.SLACK_WEBHOOK_URL;
  });

  it('is credits bought minus used, and refuses an answer it does not know', async () => {
    process.env.OPENROUTER_API_KEY = 'k';
    vi.stubGlobal('fetch', async () => Response.json({ data: { total_credits: 2285, total_usage: 2284.5 } }));
    expect(await creditLeftUsd()).toBeCloseTo(0.5);
    vi.stubGlobal('fetch', async () => Response.json({ data: {} }));
    await expect(creditLeftUsd()).rejects.toThrow(/shape/);
    vi.stubGlobal('fetch', async () => new Response('no', { status: 401 }));
    await expect(creditLeftUsd()).rejects.toThrow(/401/);
  });

  it('posts the text to the webhook, and fails loudly when Slack refuses', async () => {
    process.env.SLACK_WEBHOOK_URL = 'https://hooks.test/x';
    const sent: unknown[] = [];
    vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
      sent.push(JSON.parse(init.body));
      return new Response('ok');
    });
    vi.spyOn(console, 'log').mockImplementation(() => {});
    await say('hello');
    expect(sent).toEqual([{ text: 'sentinel-monitor: hello' }]);
    vi.stubGlobal('fetch', async () => new Response('bad', { status: 500 }));
    await expect(say('hello')).rejects.toThrow(/500/);
  });
});
